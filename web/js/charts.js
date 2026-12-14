// Chart maths for the spending donut and cash flow (pure, no DOM, so Node tests can import it).
// Everything uses effective amounts: your share of each expense after split repayments, and only
// the unlinked part of a repayment as income. Transfers between your own accounts never count.
// Dates are Singapore dates: the first 10 characters of the stored ISO datetime (+08:00).

import { splitIndex, effectiveSgd, txType } from './money.js';
import { daysInMonth, addMonths } from './budget.js';
import { monthLabel } from './format.js';

const r2 = (n) => Math.round(n * 100) / 100;
const live = (t) => t && !t.deleted && !t.dup_of;
const dateOf = (t) => String(t.datetime || '').slice(0, 10);

// The checked chart palette: light steps here, light and dark steps in styles.css (--c1 to --c9).
// Any of these colours is drawn as its palette slot, so it also gets the right dark mode step.
export const CHART_PALETTE = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647', '#0f9d9a'];
export const OTHER_GREY = '#8c8c8c';
// Each spending category's own slot, so neighbours in the donut are palette neighbours.
const SLOTS = { Food: 1, Grab: 9, Transport: 2, Groceries: 3, Shopping: 4, Entertainment: 5, Subscriptions: 6, Travel: 7, Friends: 8, Health: 8 };
// The colour swatches of version 1. A category still on one of these takes its palette slot.
const V1_SWATCHES = ['#f97316', '#3b82f6', '#22c55e', '#ec4899', '#a855f7', '#6366f1', '#14b8a6', '#16a34a', '#0ea5e9', '#f59e0b', '#ef4444', '#6b7280'];

/** The colour to draw a category in. */
export function catColour(cat) {
  if (!cat) return 'var(--uncat)';
  const c = String(cat.colour || '').trim().toLowerCase();
  const slot = cat.name === 'Other' ? 'var(--c-other)' : SLOTS[cat.name] ? `var(--c${SLOTS[cat.name]})` : '';
  const i = CHART_PALETTE.indexOf(c);
  if (i >= 0) return `var(--c${i + 1})`;
  if (c === OTHER_GREY) return 'var(--c-other)';
  if (!c || c.startsWith('var(')) return slot || 'var(--c-other)';
  if (V1_SWATCHES.includes(c)) return slot || cat.colour;
  return cat.colour;
}

/** Fixed order for donut slices, so neighbouring slices are always palette neighbours. */
export function categoryOrder(categories) {
  const pos = {};
  (categories || []).forEach((c, i) => { pos[c.name] = SLOTS[c.name] !== undefined ? SLOTS[c.name] : 50 + i; });
  return (name) => (name ? (pos[name] !== undefined ? pos[name] : 98) : 99);
}

/**
 * Spending by category between two Singapore dates (inclusive, 'YYYY-MM-DD', either may be '').
 * Returns { total, rows: [{ category, amount, share, count }] } largest first, and pendingFx.
 */
export function categoryTotals(data, startDate = '', endDate = '', idx = null) {
  const txs = data.transactions || [];
  const index = idx || splitIndex(txs, data.splitLinks || []);
  const by = new Map();
  let pendingFx = 0;
  for (const t of txs) {
    if (!live(t) || txType(t) !== 'expense') continue;
    const d = dateOf(t);
    if ((startDate && d < startDate) || (endDate && d > endDate)) continue;
    const v = effectiveSgd(t, index);
    if (v === null) { pendingFx++; continue; }
    if (v <= 0) continue;
    const key = t.category || '';
    const row = by.get(key) || { category: key, amount: 0, count: 0 };
    row.amount = r2(row.amount + v);
    row.count++;
    by.set(key, row);
  }
  const rows = [...by.values()].sort((a, b) => b.amount - a.amount || (a.category < b.category ? -1 : 1));
  const total = r2(rows.reduce((s, r) => s + r.amount, 0));
  rows.forEach((r) => { r.share = total > 0 ? r.amount / total : 0; });
  return { total, rows, pendingFx };
}

/** Week buckets of a month: 1st to 7th, 8th to 14th, 15th to 21st, 22nd to 28th, then the rest. */
export function weekBuckets(key) {
  const dim = daysInMonth(key);
  const mon = monthLabel(key, false).split(' ')[0];
  const out = [];
  for (let s = 1; s <= dim; s += 7) {
    const e = Math.min(s + 6, dim);
    out.push({ start: s, end: e, label: s === e ? `${mon} ${s}` : `${mon} ${s}-${e}`, short: s === e ? String(s) : `${s}-${e}`, inflow: 0, outflow: 0 });
  }
  return out;
}

/**
 * Money in and out of one month, with weekly buckets. Expenses count your share on the
 * expense date; income counts only the part of a repayment not linked to an expense.
 */
export function cashflow(data, key, idx = null) {
  const txs = data.transactions || [];
  const index = idx || splitIndex(txs, data.splitLinks || []);
  const weeks = weekBuckets(key);
  let inflow = 0;
  let outflow = 0;
  let pendingFx = 0;
  for (const t of txs) {
    if (!live(t) || dateOf(t).slice(0, 7) !== key) continue;
    const type = txType(t);
    if (type === 'transfer') continue;
    const v = effectiveSgd(t, index);
    if (v === null) { pendingFx++; continue; }
    if (v <= 0) continue;
    const w = weeks[Math.floor((Number(dateOf(t).slice(8, 10)) - 1) / 7)];
    if (type === 'income') { inflow += v; w.inflow = r2(w.inflow + v); } else { outflow += v; w.outflow = r2(w.outflow + v); }
  }
  inflow = r2(inflow);
  outflow = r2(outflow);
  return { month: key, inflow, outflow, net: r2(inflow - outflow), weeks, pendingFx };
}

/** The last n months up to endKey, oldest first: [{ month, label, short, inflow, outflow, net }]. */
export function monthlyFlows(data, endKey, n = 6, idx = null) {
  const index = idx || splitIndex(data.transactions || [], data.splitLinks || []);
  const out = [];
  for (let i = n - 1; i >= 0; i--) {
    const k = addMonths(endKey, -i);
    const c = cashflow(data, k, index);
    out.push({ month: k, label: monthLabel(k, false), short: monthLabel(k, false).split(' ')[0], inflow: c.inflow, outflow: c.outflow, net: c.net });
  }
  return out;
}

/** A round axis maximum at or above v (1, 2 or 5 times a power of ten). */
export function niceMax(v) {
  if (!(v > 0)) return 10;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p;
}
