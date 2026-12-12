/**
 * Time.js
 * Pure date helpers. Everything the app exchanges is an ISO string in Singapore time,
 * for example "2026-12-11T16:01:00+08:00". Singapore has no daylight saving, so +08:00 is fixed.
 */

var SGT_OFFSET_MS = 8 * 3600 * 1000;

function pad2_(n) { return (n < 10 ? '0' : '') + n; }

/** Date, epoch ms or date string -> "YYYY-MM-DDTHH:mm:ss+08:00" ('' if invalid). */
function toSgtIso(value) {
  var ms = parseSgtMs(value);
  if (!isFinite(ms)) return '';
  var d = new Date(ms + SGT_OFFSET_MS);
  return d.getUTCFullYear() + '-' + pad2_(d.getUTCMonth() + 1) + '-' + pad2_(d.getUTCDate()) +
    'T' + pad2_(d.getUTCHours()) + ':' + pad2_(d.getUTCMinutes()) + ':' + pad2_(d.getUTCSeconds()) + '+08:00';
}

function nowSgtIso() { return toSgtIso(Date.now()); }

/**
 * Parses many date shapes into epoch ms. Strings without a timezone are read as Singapore time.
 * Accepts: Date objects, epoch ms, ISO with offset or Z, "2026-12-13 14:05", "2026-12-13",
 * "13/12/2026 14:05", "13/12/2026".
 */
function parseSgtMs(value) {
  if (value === null || value === undefined || value === '') return NaN;
  if (Object.prototype.toString.call(value) === '[object Date]') return value.getTime();
  if (typeof value === 'number') return value;
  var s = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) return Date.parse(s);
  var m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) return sgtMs_(+m[1], +m[2], +m[3], m[4], m[5], m[6]);
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:[ ,]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/);
  if (m) return sgtMs_(+m[3], +m[2], +m[1], m[4], m[5], m[6]);
  return NaN;
}

function sgtMs_(y, mo, d, h, mi, s) {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return NaN;
  // A date with no time is stored at noon, so it never slips into the previous or next day.
  var hour = h === undefined ? 12 : +h;
  return Date.UTC(y, mo - 1, d, hour, mi === undefined ? 0 : +mi, s === undefined ? 0 : +s) - SGT_OFFSET_MS;
}
