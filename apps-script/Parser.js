/**
 * Parser.js
 * Pure parser for DBS/POSB alert emails. No Apps Script services are used here,
 * so the same file runs in Node tests and in Apps Script.
 *
 * Entry point: parseDbsAlert({ from, subject, body, receivedAt })
 *   from        the From header, for example "DBS <ibanking.alert@dbs.com>"
 *   subject     the Subject header (only used for logging, never to classify)
 *   body        plain text or HTML body of the email
 *   receivedAt  when Gmail received the email (Date, epoch ms, or ISO string).
 *               Used to infer the year when the alert omits it.
 *
 * Returns either
 *   { ignored: true, reason: 'sender' | 'unrecognised' | 'not_completed' | 'no_amount' }
 * or
 *   { ignored: false, kind, source, direction, amount, currency, datetime,
 *     counterparty, account_last4, ref }
 *
 * To support a new alert format, see docs/MODIFY.md ("Add a new email format").
 */

var DBS_SENDERS = ['ibanking.alert@dbs.com', 'ibankingalert@dbs.com'];

var MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

// "10 Dec 02:54", "11 Dec 2026 16:01", "11 Dec 20:06"
var DT_RE = /(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+(?:(\d{4})\s+)?(\d{1,2}):(\d{2})/i;

// Money: "S$0.30", "SGD 120.00", "SGD19.20", "SGD 1,234.56"
var MONEY = '(S\\$|SGD|[A-Z]{3})?\\s*(\\d{1,3}(?:,\\d{3})+(?:\\.\\d{1,2})?|\\d+(?:\\.\\d{1,2})?)(?![\\d,])';

// Labels that start a new field. Used to stop a field value from running into the next one.
var NEXT_LABEL_RE = /\s(?:From|To|Amount|Date\s*&\s*Time|Transaction\s+Ref(?:erence)?(?:\s*No\.?)?)\s*:/i;

// Phrases that follow the last field in real emails. A field value is cut before these.
var STOP_PHRASE_RE = /\s+(?:Didn't|Didn’t|Did not|If you|If this|If unauthorised|If unauthorized|Please|Thank you|Kindly|Note:|This is|To view|For more|Regards|Yours)\b/i;

/**
 * Classify and parse one DBS alert email.
 */
function parseDbsAlert(email) {
  email = email || {};
  if (!isDbsSender_(email.from)) return { ignored: true, reason: 'sender' };

  var text = normaliseText_(email.body || '');
  var kind = classify_(text);
  if (!kind) return { ignored: true, reason: 'unrecognised' };
  if ((kind === 'paynow_out' || kind === 'fast_out') && !/transaction\s+was\s+(?:successfully\s+)?completed/i.test(text)) {
    return { ignored: true, reason: 'not_completed' };
  }

  var receivedMs = toMs_(email.receivedAt);
  var result = { ignored: false, kind: kind, currency: 'SGD', ref: '' };

  if (kind === 'paynow_in') {
    var re = new RegExp('received\\s+' + MONEY + '\\s+via\\s+PayNow\\s+on\\s+([^\\n]+)', 'i');
    var m = text.match(re);
    if (!m) return { ignored: true, reason: 'no_amount' };
    result.currency = currencyCode_(m[1]);
    result.amount = parseAmount_(m[2]);
    result.datetime = parseDateTime_(m[3], receivedMs);
    result.direction = 'in';
    result.source = 'dbs_paynow_in';
    result.counterparty = cleanName_(labelValue_(text, 'From'));
    result.account_last4 = last4_(labelValue_(text, 'To')) || last4_(text);
  } else {
    var amt = text.match(new RegExp('Amount\\s*:\\s*' + MONEY, 'i'));
    if (!amt) return { ignored: true, reason: 'no_amount' };
    result.currency = currencyCode_(amt[1]);
    result.amount = parseAmount_(amt[2]);
    var dtLabel = text.match(/Date\s*&\s*Time\s*:\s*([^\n]+)/i);
    result.datetime = parseDateTime_(dtLabel ? dtLabel[1] : text, receivedMs);
    result.direction = 'out';
    result.source = kind === 'nets' ? 'dbs_nets' : kind === 'fast_out' ? 'dbs_fast_out' : 'dbs_paynow_out';
    result.counterparty = cleanName_(labelValue_(text, 'To'));
    result.account_last4 = last4_(labelValue_(text, 'From')) || last4_(text);
  }

  if (!(result.amount > 0)) return { ignored: true, reason: 'no_amount' };
  if (!result.datetime) result.datetime = sgtIsoFromMs_(receivedMs);

  var ref = text.match(/Transaction\s+Ref(?:erence)?(?:\s*No\.?)?\s*:\s*([A-Za-z0-9]+)/i);
  if (ref) result.ref = ref[1];
  return result;
}

// ---------- classification ----------

function classify_(text) {
  if (/NETS\s+Scan\s*&\s*Pay\s+transaction/i.test(text)) return 'nets';
  if (/You\s+have\s+received\s+(?:SGD|S\$)/i.test(text) && /PayNow/i.test(text)) return 'paynow_in';
  if (/We\s+refer\s+to\s+your\s+PAYNOW/i.test(text)) return 'paynow_out';
  // Bank transfer to another account by account number (often your own account at another bank).
  if (/We\s+refer\s+to\s+your\s+FAST\s+Interbank\s+Funds\s+Transfer/i.test(text)) return 'fast_out';
  return null;
}

function isDbsSender_(from) {
  var s = String(from || '').toLowerCase();
  var m = s.match(/[a-z0-9._%+-]+@[a-z0-9.-]+/g);
  if (!m) return false;
  return DBS_SENDERS.indexOf(m[m.length - 1]) !== -1;
}

// ---------- text helpers ----------

function normaliseText_(body) {
  var s = String(body);
  if (/<[a-z!][\s\S]*>/i.test(s)) {
    s = s
      .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|tr|li|h\d|table|tbody)>/gi, '\n')
      .replace(/<\/td>/gi, ' ')
      .replace(/<[^>]+>/g, ' ');
  }
  s = decodeEntities_(s).replace(/\r\n?/g, '\n');
  return s
    .split('\n')
    .map(function (line) { return line.replace(/[ \t\xa0]+/g, ' ').trim(); })
    .filter(function (line) { return line.length > 0; })
    .join('\n');
}

function decodeEntities_(s) {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, function (_, n) { return String.fromCharCode(parseInt(n, 10)); })
    .replace(/&#x([0-9a-f]+);/gi, function (_, n) { return String.fromCharCode(parseInt(n, 16)); });
}

/** Value after "Label:" on the same line, stopped at the next label or a closing phrase. */
function labelValue_(text, label) {
  var re = new RegExp('(?:^|\\s)' + label + '\\s*:\\s*([^\\n]*)', 'i');
  var m = text.match(re);
  if (!m) return '';
  var v = m[1];
  var next = v.match(NEXT_LABEL_RE);
  if (next) v = v.slice(0, next.index);
  var stop = v.match(STOP_PHRASE_RE);
  if (stop) v = v.slice(0, stop.index);
  return v.trim().replace(/[.,;]+$/, '');
}

/** Drops bracketed suffixes like "(MOBILE ending 0000)" or "(ALIAS)". */
function cleanName_(s) {
  var v = String(s || '').trim();
  var prev;
  do {
    prev = v;
    v = v.replace(/\s*\([^()]*\)\s*$/, '').trim();
  } while (v !== prev && v.length > 0);
  return (v || String(s || '').trim()).replace(/\s+/g, ' ');
}

function last4_(s) {
  var m = String(s || '').match(/ending\s+(\d{4})\b/i);
  return m ? m[1] : '';
}

function currencyCode_(token) {
  if (!token) return 'SGD';
  var t = token.toUpperCase();
  return t === 'S$' ? 'SGD' : t;
}

function parseAmount_(s) {
  var n = parseFloat(String(s).replace(/,/g, ''));
  return isFinite(n) ? Math.round(n * 100) / 100 : NaN;
}

// ---------- date helpers (all output in SGT, +08:00) ----------

function parseDateTime_(s, receivedMs) {
  var m = String(s || '').match(DT_RE);
  if (!m) return '';
  var day = parseInt(m[1], 10);
  var month = MONTHS[m[2].slice(0, 3).toLowerCase()];
  var hour = parseInt(m[4], 10);
  var minute = parseInt(m[5], 10);
  if (day < 1 || day > 31 || hour > 23 || minute > 59) return '';
  var year = m[3] ? parseInt(m[3], 10) : inferYear(month, receivedMs);
  return pad_(year, 4) + '-' + pad_(month + 1, 2) + '-' + pad_(day, 2) + 'T' + pad_(hour, 2) + ':' + pad_(minute, 2) + ':00+08:00';
}

/**
 * Alerts like "10 Dec 02:54" have no year. Use the email's received date (in SGT).
 * If the months are more than 6 apart, the alert belongs to the neighbouring year:
 *   alert in Dec, email in Jan  -> previous year
 *   alert in Jan, email in Dec  -> next year (clock skew around midnight on 31 Dec)
 */
function inferYear(monthIndex, receivedMs) {
  var ms = isFinite(receivedMs) ? receivedMs : Date.now();
  var sgt = new Date(ms + 8 * 3600 * 1000);
  var y = sgt.getUTCFullYear();
  var m = sgt.getUTCMonth();
  if (monthIndex - m > 6) return y - 1;
  if (m - monthIndex > 6) return y + 1;
  return y;
}

function toMs_(v) {
  if (v === undefined || v === null || v === '') return NaN;
  if (typeof v === 'number') return v;
  if (Object.prototype.toString.call(v) === '[object Date]') return v.getTime();
  if (/^\d+$/.test(String(v))) return parseInt(v, 10);
  return new Date(v).getTime();
}

function sgtIsoFromMs_(ms) {
  var d = new Date((isFinite(ms) ? ms : Date.now()) + 8 * 3600 * 1000);
  return pad_(d.getUTCFullYear(), 4) + '-' + pad_(d.getUTCMonth() + 1, 2) + '-' + pad_(d.getUTCDate(), 2) +
    'T' + pad_(d.getUTCHours(), 2) + ':' + pad_(d.getUTCMinutes(), 2) + ':00+08:00';
}

function pad_(n, width) {
  var s = String(n);
  while (s.length < width) s = '0' + s;
  return s;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { parseDbsAlert: parseDbsAlert, inferYear: inferYear, DBS_SENDERS: DBS_SENDERS };
}
