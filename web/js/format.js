// Formatting helpers. All dates are shown in Singapore time.

const SGT_MS = 8 * 3600 * 1000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function escapeHtml(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

export function money(n, currency = 'SGD', { sign = false, decimals } = {}) {
  const v = Number(n) || 0;
  const abs = Math.abs(v);
  const d = decimals ?? (['JPY', 'KRW', 'VND', 'IDR', 'TWD'].includes(currency) ? 0 : 2);
  const body = abs.toLocaleString('en-SG', { minimumFractionDigits: d, maximumFractionDigits: d });
  const prefix = currency === 'SGD' ? 'S$' : `${currency} `;
  const s = sign ? (v < 0 ? '-' : '+') : v < 0 ? '-' : '';
  return `${s}${prefix}${body}`;
}

/** Signed money for a transaction: -S$4.50 for spending, +S$120.00 for income. */
export function txMoney(tx) {
  const v = tx.direction === 'in' ? Number(tx.amount) : -Number(tx.amount);
  return money(v, tx.currency || 'SGD', { sign: true });
}

/** Current Singapore wall-clock parts. */
export function sgtNowParts(nowMs = Date.now()) {
  const d = new Date(nowMs + SGT_MS);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), hh: d.getUTCHours(), mm: d.getUTCMinutes() };
}

const p2 = (n) => String(n).padStart(2, '0');

/** "2026-12-13T14:05" for <input type="datetime-local">, in SGT. */
export function sgtLocalInputValue(iso) {
  if (iso) return String(iso).slice(0, 16);
  const n = sgtNowParts();
  return `${n.y}-${p2(n.m)}-${p2(n.d)}T${p2(n.hh)}:${p2(n.mm)}`;
}

export function localInputToIso(v) {
  return v ? `${v.slice(0, 16)}:00+08:00` : '';
}

/** "Sat 13 Dec" (adds the year when it is not this year). */
export function dayLabel(isoDate, nowMs = Date.now()) {
  const [y, m, d] = isoDate.slice(0, 10).split('-').map(Number);
  const dow = DAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  const n = sgtNowParts(nowMs);
  const today = `${n.y}-${p2(n.m)}-${p2(n.d)}`;
  const yd = new Date(Date.UTC(n.y, n.m - 1, n.d - 1));
  const yesterday = `${yd.getUTCFullYear()}-${p2(yd.getUTCMonth() + 1)}-${p2(yd.getUTCDate())}`;
  if (isoDate.slice(0, 10) === today) return 'Today';
  if (isoDate.slice(0, 10) === yesterday) return 'Yesterday';
  return `${dow} ${d} ${MONTHS[m - 1]}${y !== n.y ? ` ${y}` : ''}`;
}

export function timeLabel(iso) {
  const hh = Number(iso.slice(11, 13));
  const mm = iso.slice(14, 16);
  const h12 = hh % 12 === 0 ? 12 : hh % 12;
  return `${h12}:${mm} ${hh < 12 ? 'am' : 'pm'}`;
}

/** "2026-12" -> "December 2026" */
export function monthLabel(ym, long = true) {
  const [y, m] = ym.split('-').map(Number);
  return `${(long ? MONTHS_LONG : MONTHS)[m - 1]} ${y}`;
}

export function shortDate(isoDate) {
  const [, m, d] = isoDate.slice(0, 10).split('-').map(Number);
  return `${d} ${MONTHS[m - 1]}`;
}

export function relativeTime(iso, nowMs = Date.now()) {
  if (!iso) return 'never';
  const diff = Math.round((nowMs - Date.parse(iso)) / 60000);
  if (!isFinite(diff)) return 'unknown';
  if (diff < 1) return 'just now';
  if (diff < 60) return `${diff} min ago`;
  if (diff < 1440) return `${Math.round(diff / 60)} h ago`;
  return `${Math.round(diff / 1440)} days ago`;
}

export const SOURCE_LABELS = {
  manual: 'Added in app',
  sheet: 'Typed in Sheet',
  apple_pay: 'Apple Pay',
  dbs_nets: 'NETS',
  dbs_paynow_in: 'PayNow in',
  dbs_paynow_out: 'PayNow out',
  dbs_fast_out: 'Bank transfer',
};

export function sourceLabel(s) {
  return SOURCE_LABELS[s] || s || 'Unknown';
}
