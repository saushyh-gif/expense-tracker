/**
 * Ingest.js
 * Time-driven job (every 5 minutes): reads DBS alert emails with the Gmail API
 * (read-only scope), parses them and adds new transactions to the Sheet.
 *
 * Safety rules:
 *  - Each Gmail message is processed once (ids are logged in ProcessedMessages).
 *  - The same alert never creates two rows (dedupe_key = Transaction Ref or a hash).
 *  - Existing rows are never overwritten, so your edits always survive.
 */

var MAX_MESSAGES_PER_RUN = 60;

function ingestEmails() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { skipped: 'busy' };
  try {
    var summary = runIngestion_();
    console.log('Ingestion: ' + JSON.stringify(summary));
    return summary;
  } finally {
    lock.releaseLock();
  }
}

/**
 * One-off catch-up: looks back `days` (default: backfill_days from Config) instead of the short window and keeps
 * going until every unprocessed DBS email in that range is done (or about 4 minutes pass).
 * Emails logged earlier as ignored:unrecognised are tried again, so a format the parser has
 * since learned (like FAST transfers) gets imported without editing ProcessedMessages.
 * Safe to run any time: processed messages are skipped and dedupe keys stop duplicate rows.
 * Run it from the Apps Script editor if emails were missed (for example the first-run gap
 * fixed in Milestone 0).
 */
function catchUpEmails(days) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return { skipped: 'busy' };
  try {
    var lookback = Number(days) || Number(readConfig().backfill_days) || 60;
    var started = Date.now();
    var total = { runs: 0, added: 0, duplicates: 0, ignored: 0, errors: 0, remaining: 0 };
    do {
      var s = runIngestion_({ days: lookback, retryUnrecognised: true });
      total.runs++;
      ['added', 'duplicates', 'ignored', 'errors'].forEach(function (k) { total[k] += s[k]; });
      total.remaining = s.remaining;
    } while (total.remaining > 0 && Date.now() - started < 240000);
    console.log('Catch-up: ' + JSON.stringify(total));
    return total;
  } finally {
    lock.releaseLock();
  }
}

function runIngestion_(opts) {
  opts = opts || {};
  var cfg = readConfig();
  var days = opts.days || lookbackDays_(cfg);
  var query = 'from:(' + DBS_SENDERS.join(' OR ') + ') newer_than:' + days + 'd';

  var processedTable = readTable(TABS.processed);
  var seen = {};
  var wasUnrecognised = {};
  processedTable.rows.forEach(function (r) {
    if (opts.retryUnrecognised && r.result === 'ignored:unrecognised') wasUnrecognised[r.message_id] = true;
    else seen[r.message_id] = true;
  });
  // A message can be logged as unrecognised and later as added: the later result wins.
  Object.keys(wasUnrecognised).forEach(function (id) { if (seen[id]) delete wasUnrecognised[id]; });

  var ids = listMessageIds_(query, 500).filter(function (id) { return !seen[id]; });
  ids.reverse(); // Gmail lists newest first; process oldest first so rows appear in order.
  var batch = ids.slice(0, MAX_MESSAGES_PER_RUN);

  var table = readTable(TABS.tx);
  var ctx = { table: table, rules: readRules(), fx: readFxRates(), config: cfg, byKey: indexByKey_(table) };
  // More unprocessed messages than one run takes: the rest wait for the next run.
  var remaining = ids.length - batch.length;
  var summary = { query: query, found: ids.length, added: 0, duplicates: 0, ignored: 0, errors: 0, remaining: remaining };
  var log = [];

  batch.forEach(function (id) {
    try {
      var msg = Gmail.Users.Messages.get('me', id, { format: 'full' });
      var parsed = parseDbsAlert(emailFromMessage_(msg));
      if (parsed.ignored) {
        summary.ignored++;
        if (wasUnrecognised[id] && parsed.reason === 'unrecognised') return; // still unknown: already logged
        log.push({ message_id: id, processed_at: nowSgtIso(), result: 'ignored:' + parsed.reason, tx_id: '' });
        return;
      }
      var res = insertTransaction_(parsed, ctx);
      if (res.status === 'added') summary.added++; else summary.duplicates++;
      log.push({ message_id: id, processed_at: nowSgtIso(), result: res.status, tx_id: res.tx ? res.tx.id : '' });
    } catch (e) {
      // Not logged as processed, so it is retried on the next run.
      summary.errors++;
      console.error('Message ' + id + ' failed: ' + (e && e.stack ? e.stack : e));
    }
  });

  appendObjects(processedTable, log);
  fillMissingRows_(table);
  fillFxAmounts_(table);
  try {
    ensureSummaryCurrent_(cfg);
  } catch (e) {
    console.warn('Summary rebuild skipped: ' + e);
  }
  try {
    maybeSnapshotRates_(cfg);
  } catch (e) {
    console.warn('Rate snapshot skipped: ' + e); // never let rates stop email import
  }
  // Only move the window forward once nothing is left waiting. Otherwise the next run would use a
  // short window and never see the older half of the backlog (the bug Milestone 0 found).
  if (remaining === 0 && !opts.days) {
    setConfigValue('last_ingest_at', nowSgtIso());
    if (String(cfg.first_run_done).toLowerCase() !== 'true') setConfigValue('first_run_done', 'TRUE');
  }
  return summary;
}

/** First run: backfill_days (default 60). Later runs: since the last run, at least 2 days. */
function lookbackDays_(cfg) {
  var backfill = Number(cfg.backfill_days) || 60;
  if (String(cfg.first_run_done).toLowerCase() !== 'true') return backfill;
  var last = parseSgtMs(cfg.last_ingest_at);
  if (!isFinite(last)) return backfill;
  var days = Math.ceil((Date.now() - last) / 86400000) + 1;
  return Math.min(Math.max(days, 2), backfill);
}

function listMessageIds_(query, limit) {
  var ids = [];
  var pageToken;
  do {
    var opts = { q: query, maxResults: 100 };
    if (pageToken) opts.pageToken = pageToken;
    var res = Gmail.Users.Messages.list('me', opts);
    (res.messages || []).forEach(function (m) { ids.push(m.id); });
    pageToken = res.nextPageToken;
  } while (pageToken && ids.length < limit);
  return ids;
}

/** Gmail API message -> { from, subject, body, receivedAt } for the parser. */
function emailFromMessage_(msg) {
  var headers = (msg.payload && msg.payload.headers) || [];
  var header = function (name) {
    for (var i = 0; i < headers.length; i++) if (String(headers[i].name).toLowerCase() === name) return headers[i].value;
    return '';
  };
  var plain = findPart_(msg.payload, 'text/plain');
  var html = findPart_(msg.payload, 'text/html');
  var part = plain || html;
  return {
    from: header('from'),
    subject: header('subject'),
    body: part ? decodeBase64Url_(part.body.data) : (msg.snippet || ''),
    receivedAt: Number(msg.internalDate),
  };
}

function findPart_(part, mimeType) {
  if (!part) return null;
  if (part.mimeType === mimeType && part.body && part.body.data) return part;
  var parts = part.parts || [];
  for (var i = 0; i < parts.length; i++) {
    var found = findPart_(parts[i], mimeType);
    if (found) return found;
  }
  return null;
}

// The Gmail advanced service may hand back body data as a byte array or as a web-safe
// base64 string, depending on the field. Handle both.
function decodeBase64Url_(data) {
  if (Array.isArray(data)) return Utilities.newBlob(data).getDataAsString('UTF-8');
  return Utilities.newBlob(Utilities.base64DecodeWebSafe(String(data))).getDataAsString('UTF-8');
}
