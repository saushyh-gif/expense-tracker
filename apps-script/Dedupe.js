/**
 * Dedupe.js
 * Pure helpers for duplicate handling.
 *  - dedupeKey(tx): stable key so re-running ingestion never adds the same alert twice.
 *  - findLikelyDuplicate(tx, rows): spots the same purchase captured by two sources
 *    (for example Apple Pay and a manual entry) so it can be flagged for you to confirm.
 */

var NAME_NOISE_WORDS = ['PTE', 'LTD', 'PRIVATE', 'LIMITED', 'SG', 'SGP', 'SINGAPORE', 'THE', 'CO', 'INC', 'LLP'];

function sha256Hex(text) {
  if (typeof Utilities !== 'undefined' && Utilities.computeDigest) {
    var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(text), Utilities.Charset.UTF_8);
    return bytes.map(function (b) { var v = (b + 256) % 256; return (v < 16 ? '0' : '') + v.toString(16); }).join('');
  }
  return require('crypto').createHash('sha256').update(String(text), 'utf8').digest('hex');
}

/** "Kopi Corner Pte. Ltd." -> "KOPI CORNER" */
function normaliseName(s) {
  var words = String(s || '')
    .toUpperCase()
    .replace(/&/g, ' AND ')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(function (w) { return w && NAME_NOISE_WORDS.indexOf(w) === -1; });
  return words.join(' ');
}

/** Transaction Ref when present, otherwise a hash of datetime, amount and counterparty. */
function dedupeKey(tx) {
  if (tx.ref) return 'ref:' + String(tx.ref).trim();
  var amount = Number(tx.amount || 0).toFixed(2);
  var basis = [tx.datetime, amount, tx.currency || 'SGD', tx.direction || '', normaliseName(tx.counterparty)].join('|');
  return 'h:' + sha256Hex(basis).slice(0, 40);
}

/** 0 (different) to 1 (same) similarity of two merchant names. */
function nameSimilarity(a, b) {
  var na = normaliseName(a);
  var nb = normaliseName(b);
  if (!na || !nb) return 0;
  var ca = na.replace(/ /g, '');
  var cb = nb.replace(/ /g, '');
  if (ca === cb) return 1;
  var shorter = ca.length <= cb.length ? ca : cb;
  var longer = shorter === ca ? cb : ca;
  if (shorter.length >= 4 && longer.indexOf(shorter) !== -1) return 0.9;
  var ta = na.split(' ');
  var tb = nb.split(' ');
  var common = ta.filter(function (t) { return tb.indexOf(t) !== -1; }).length;
  var dice = (2 * common) / (ta.length + tb.length);
  var prefix = ca.slice(0, 4) === cb.slice(0, 4) && shorter.length >= 4 ? 0.6 : 0;
  return Math.max(dice, prefix);
}

function sgdValue_(row) {
  var sgd = Number(row.amount_sgd);
  if (row.amount_sgd !== '' && row.amount_sgd !== null && row.amount_sgd !== undefined && isFinite(sgd) && sgd > 0) return sgd;
  if (!row.currency || String(row.currency).toUpperCase() === 'SGD') return Number(row.amount);
  return NaN;
}

function sameAmount_(a, b) {
  var sa = sgdValue_(a);
  var sb = sgdValue_(b);
  if (isFinite(sa) && isFinite(sb)) return Math.abs(sa - sb) < 0.005;
  return String(a.currency).toUpperCase() === String(b.currency).toUpperCase() &&
    Math.abs(Number(a.amount) - Number(b.amount)) < 0.005;
}

/**
 * Returns the id of an existing row that is probably the same purchase as tx, or ''.
 * Rules: different source, same direction, same amount, within windowMinutes, similar merchant.
 */
function findLikelyDuplicate(tx, rows, opts) {
  opts = opts || {};
  var windowMs = (opts.windowMinutes || 10) * 60 * 1000;
  var minSim = opts.minSimilarity === undefined ? 0.5 : opts.minSimilarity;
  var t = Date.parse(tx.datetime);
  if (!isFinite(t)) return '';
  var best = '';
  var bestScore = -1;
  for (var i = 0; i < rows.length; i++) {
    var r = rows[i];
    if (!r || !r.id || r.id === tx.id) continue;
    if (r.deleted === true || r.dup_of) continue;
    if (r.source === tx.source || r.direction !== tx.direction) continue;
    if (!sameAmount_(r, tx)) continue;
    var rt = Date.parse(r.datetime);
    if (!isFinite(rt) || Math.abs(rt - t) > windowMs) continue;
    var sim = nameSimilarity(r.counterparty, tx.counterparty);
    if (sim < minSim) continue;
    var score = sim - Math.abs(rt - t) / windowMs / 10;
    if (score > bestScore) { bestScore = score; best = r.id; }
  }
  return best;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { dedupeKey: dedupeKey, normaliseName: normaliseName, nameSimilarity: nameSimilarity, findLikelyDuplicate: findLikelyDuplicate, sha256Hex: sha256Hex };
}
