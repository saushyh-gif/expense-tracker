// The one overall monthly budget (pure, no DOM, so Node tests can import it).
// Budget months are calendar months in Singapore time. Spending counts your share of each
// expense (after split repayments), in SGD, from every account; transfers and income never
// count, and expenses marked "Not in budget" are listed apart.

import { splitIndex, effectiveSgd, txType } from './money.js';

const SGT_MS = 8 * 3600e3;
const r2 = (n) => Math.round(n * 100) / 100;
const p2 = (n) => String(n).padStart(2, '0');

/** "2026-12" for a time (ms) in Singapore. */
export function monthKeyAt(ms) {
  const d = new Date(ms + SGT_MS);
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}`;
}

export function addMonths(key, n) {
  const [y, m] = key.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}`;
}

export function daysInMonth(key) {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

/**
 * The budget for a month: the latest one set for that month or any month before it.
 * Before anything was set, the old monthly allowance (if any) stands in.
 */
export function budgetFor(budgets, key, fallback = 0) {
  let best = null;
  for (const b of budgets || []) if (b.month <= key && (!best || b.month > best.month)) best = b;
  return best ? Number(best.amount) || 0 : Number(fallback) || 0;
}

/** Status from what is left: good above 50%, warn 20 to 50%, critical under 20%, over below 0. */
export function budgetStatus(budget, remaining) {
  if (!(budget > 0)) return 'none';
  if (remaining < 0) return 'over';
  const f = remaining / budget;
  return f > 0.5 ? 'good' : f >= 0.2 ? 'warn' : 'critical';
}

/**
 * Everything the budget screens show for one month.
 * data: { transactions, splitLinks, budgets, config }.
 */
export function budgetModel(data, key, nowMs = Date.now(), idx = null) {
  const txs = data.transactions || [];
  const index = idx || splitIndex(txs, data.splitLinks || []);
  const budget = budgetFor(data.budgets, key, data.config && data.config.monthly_allowance);
  let spent = 0;
  let pendingFx = 0;
  const excluded = [];
  for (const tx of txs) {
    if (tx.deleted || tx.dup_of || txType(tx) !== 'expense') continue;
    if (String(tx.datetime || '').slice(0, 7) !== key) continue;
    if (tx.exclude_from_budget === true) { excluded.push(tx); continue; }
    const v = effectiveSgd(tx, index);
    if (v === null) { pendingFx++; continue; }
    spent += v;
  }
  spent = r2(spent);
  const remaining = r2(budget - spent);
  const nowKey = monthKeyAt(nowMs);
  const dim = daysInMonth(key);
  const today = new Date(nowMs + SGT_MS).getUTCDate();
  // Days left includes today.
  const daysLeft = key < nowKey ? 0 : key > nowKey ? dim : dim - today + 1;
  const fraction = budget > 0 ? Math.max(0, Math.min(1, remaining / budget)) : 0;
  return {
    month: key,
    budget,
    spent,
    remaining,
    daysLeft,
    daysInMonth: dim,
    daily: daysLeft > 0 && remaining > 0 ? r2(remaining / daysLeft) : 0,
    fraction,
    status: budgetStatus(budget, remaining),
    excluded: excluded.sort((a, b) => (a.datetime < b.datetime ? 1 : -1)),
    excludedTotal: r2(excluded.reduce((s, t) => s + (effectiveSgd(t, index) || 0), 0)),
    pendingFx,
    isCurrent: key === nowKey,
    isPast: key < nowKey,
  };
}

/** Months to list under "Past months": from the first budget or transaction up to last month. */
export function pastMonths(data, nowMs = Date.now(), max = 12) {
  const now = monthKeyAt(nowMs);
  const keys = [
    ...(data.budgets || []).map((b) => b.month),
    ...(data.transactions || []).filter((t) => !t.deleted).map((t) => String(t.datetime || '').slice(0, 7)),
  ].filter((k) => /^\d{4}-\d{2}$/.test(k) && k < now);
  if (!keys.length) return [];
  const first = keys.sort()[0];
  const out = [];
  for (let k = addMonths(now, -1); k >= first && out.length < max; k = addMonths(k, -1)) out.push(k);
  return out;
}
