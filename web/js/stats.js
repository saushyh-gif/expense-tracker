// Pure maths for the Home screen and filters. No DOM here, so Node tests can import it.
// Transactions carry datetime as "YYYY-MM-DDTHH:mm:ss+08:00", so the first 10 characters
// are always the Singapore calendar date.

import { sgtNowParts } from './format.js';
import { splitIndex, effectiveSgd } from './money.js';

const p2 = (n) => String(n).padStart(2, '0');
const ymd = (y, m, d) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${dt.getUTCFullYear()}-${p2(dt.getUTCMonth() + 1)}-${p2(dt.getUTCDate())}`;
};
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);

/**
 * The allowance period containing "now". resetDay 1 = calendar month.
 * Returns { start, end (exclusive), today, daysTotal, daysElapsed, daysLeft, label }.
 */
export function periodFor(nowMs = Date.now(), resetDay = 1) {
  const r = Math.min(Math.max(Math.floor(Number(resetDay) || 1), 1), 28);
  const n = sgtNowParts(nowMs);
  const today = ymd(n.y, n.m, n.d);
  const startMonth = n.d >= r ? n.m : n.m - 1;
  return makePeriod(ymd(n.y, startMonth, r), r, today);
}

function makePeriod(start, r, today) {
  const [y, m] = start.split('-').map(Number);
  const end = ymd(y, m + 1, r);
  const daysTotal = daysBetween(start, end);
  const daysElapsed = Math.min(Math.max(daysBetween(start, today) + 1, 0), daysTotal);
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const label = r === 1 ? `${MONTHS[m - 1]} ${y}` : `${start.slice(8)} ${MONTHS[m - 1].slice(0, 3)} to ${ymd(y, m + 1, r - 1).slice(8)} ${MONTHS[(m) % 12].slice(0, 3)}`;
  return { start, end, today, resetDay: r, daysTotal, daysElapsed, daysLeft: daysTotal - daysElapsed + 1, label };
}

export function previousPeriod(period) {
  const [y, m] = period.start.split('-').map(Number);
  const start = ymd(y, m - 1, period.resetDay);
  // "today" in the previous period = the same number of days in, for fair comparison.
  const [sy, sm, sd] = start.split('-').map(Number);
  const sameDay = ymd(sy, sm, sd + period.daysElapsed - 1);
  return makePeriod(start, period.resetDay, sameDay);
}

export const dateOf = (tx) => String(tx.datetime || '').slice(0, 10);
export const inRange = (tx, start, end) => { const d = dateOf(tx); return d >= start && d < end; };

/** Counts towards totals: not deleted and not waiting for a duplicate decision. */
export const counted = (tx) => !tx.deleted && !tx.dup_of;

/** Money moved between your own accounts: never spending or income. */
export const isTransfer = (tx) => String(tx.type || '').toLowerCase() === 'transfer';

/** expense, income or transfer (rows from before v2 have no type: use the direction). */
export function typeOf(tx) {
  const t = String(tx.type || '').toLowerCase();
  if (t === 'expense' || t === 'income' || t === 'transfer') return t;
  return tx.direction === 'in' ? 'income' : 'expense';
}

/** SGD value, or null while a foreign amount waits for an FX rate. */
export function sgdOf(tx) {
  const sgd = Number(tx.amount_sgd);
  if (tx.amount_sgd !== '' && tx.amount_sgd !== null && tx.amount_sgd !== undefined && isFinite(sgd)) return sgd;
  if (!tx.currency || tx.currency === 'SGD') return Number(tx.amount) || 0;
  return null;
}

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Totals for [start, end). With a split index (money.js splitIndex), expenses count only your
 * share and Split repayments only their unlinked part.
 */
export function summarize(txs, start, end, idx = null) {
  const out = { spent: 0, income: 0, net: 0, byCategory: {}, incomeByCategory: {}, pendingFx: 0, count: 0 };
  for (const tx of txs) {
    if (!counted(tx) || isTransfer(tx) || !inRange(tx, start, end)) continue;
    const v = idx ? effectiveSgd(tx, idx) : sgdOf(tx);
    if (v === null) { out.pendingFx++; continue; }
    out.count++;
    const cat = tx.category || '';
    if (tx.direction === 'in') {
      out.income += v;
      out.incomeByCategory[cat] = (out.incomeByCategory[cat] || 0) + v;
    } else {
      out.spent += v;
      out.byCategory[cat] = (out.byCategory[cat] || 0) + v;
    }
  }
  out.spent = round2(out.spent);
  out.income = round2(out.income);
  out.net = round2(out.income - out.spent);
  return out;
}

export function budgetStatus(spent, budget) {
  if (!(Number(budget) > 0)) return 'none';
  const ratio = spent / Number(budget);
  if (ratio > 1) return 'over';
  if (ratio >= 0.8) return 'warn';
  return 'ok';
}

/** Everything the Home screen shows. */
export function homeModel(txs, categories, config, nowMs = Date.now(), links = []) {
  const period = periodFor(nowMs, config.allowance_reset_day);
  const prev = previousPeriod(period);
  const idx = splitIndex(txs, links);
  const cur = summarize(txs, period.start, period.end, idx);
  const lastToDate = summarize(txs, prev.start, nextDay(prev.today), idx);
  const lastFull = summarize(txs, prev.start, prev.end, idx);
  const allowance = Number(config.monthly_allowance) || 0;
  const left = round2(allowance - cur.spent);
  const perDay = period.daysLeft > 0 ? round2(Math.max(left, 0) / period.daysLeft) : 0;

  const catByName = Object.fromEntries(categories.map((c) => [c.name, c]));
  const names = new Set([...Object.keys(cur.byCategory), ...categories.filter((c) => Number(c.budget) > 0 && c.type !== 'income').map((c) => c.name)]);
  const rows = [...names].map((name) => {
    const spent = round2(cur.byCategory[name] || 0);
    const cat = catByName[name];
    const budget = cat && Number(cat.budget) > 0 ? Number(cat.budget) : null;
    return { name: name || 'Needs categorising', key: name, colour: cat ? cat.colour : '#9CA3AF', spent, budget, status: budgetStatus(spent, budget) };
  }).sort((a, b) => b.spent - a.spent || (b.budget || 0) - (a.budget || 0));

  return {
    period,
    current: cur,
    lastToDate,
    lastFull,
    change: lastToDate.spent > 0 ? round2(((cur.spent - lastToDate.spent) / lastToDate.spent) * 100) : null,
    allowance,
    left,
    perDay,
    usedRatio: allowance > 0 ? cur.spent / allowance : null,
    categories: rows,
    maxCategorySpent: Math.max(0, ...rows.map((r) => Math.max(r.spent, r.budget || 0))),
  };
}

function nextDay(d) {
  const [y, m, dd] = d.split('-').map(Number);
  return ymd(y, m, dd + 1);
}

/** Filters for the Transactions screen. */
export function filterTx(txs, { q = '', month = '', category = '', source = '', direction = '', type = '' } = {}) {
  const needle = q.trim().toLowerCase();
  return txs.filter((tx) => {
    if (tx.deleted) return false;
    if (month && dateOf(tx).slice(0, 7) !== month) return false;
    if (category === '__none__' ? (tx.category || isTransfer(tx)) : category && tx.category !== category) return false;
    if (source && tx.source !== source) return false;
    if (direction && tx.direction !== direction) return false;
    if (type && typeOf(tx) !== type) return false;
    if (needle) {
      const hay = `${tx.counterparty} ${tx.category} ${tx.notes} ${tx.amount}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });
}

export function monthsPresent(txs) {
  return [...new Set(txs.filter((t) => !t.deleted).map((t) => dateOf(t).slice(0, 7)).filter(Boolean))].sort().reverse();
}

/** Groups (already sorted newest first) transactions by day: [{ date, items, spent, income }]. */
export function groupByDay(txs, idx = null) {
  const groups = [];
  let cur = null;
  for (const tx of txs) {
    const d = dateOf(tx);
    if (!cur || cur.date !== d) { cur = { date: d, items: [], spent: 0, income: 0 }; groups.push(cur); }
    cur.items.push(tx);
    const v = (idx ? effectiveSgd(tx, idx) : sgdOf(tx)) || 0;
    if (counted(tx) && !isTransfer(tx)) { if (tx.direction === 'in') cur.income += v; else cur.spent += v; }
  }
  return groups;
}

export function sortNewestFirst(txs) {
  return [...txs].sort((a, b) => (a.datetime < b.datetime ? 1 : a.datetime > b.datetime ? -1 : 0));
}

/**
 * Payees you have used, most frequent first, with the category you last gave each.
 * Used for autocomplete and to pre-fill the category when you type a known payee.
 */
export function payeeSuggestions(txs) {
  const map = new Map();
  for (const tx of sortNewestFirst(txs)) {
    if (tx.deleted || !tx.counterparty) continue;
    const key = tx.counterparty.trim().toLowerCase();
    const e = map.get(key) || { name: tx.counterparty.trim(), count: 0, category: '', direction: tx.direction };
    e.count++;
    if (!e.category && tx.category) e.category = tx.category;
    map.set(key, e);
  }
  return [...map.values()].sort((a, b) => b.count - a.count);
}

/** Uncategorised, not deleted, not a pending duplicate: the "Needs categorising" inbox. */
export const needsCategory = (txs) => sortNewestFirst(txs.filter((t) => !t.deleted && !t.category && !t.dup_of && !isTransfer(t)));
export const pendingDuplicates = (txs) => sortNewestFirst(txs.filter((t) => !t.deleted && t.dup_of));
