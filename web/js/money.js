// Money logic for v2, pure functions only (tested in tests/money.test.js).
// Nothing here is stored: every balance is worked out from transactions and the balances you
// entered (anchors), so it can never drift away from the rows in the Sheet.

const r2 = (x) => Math.round((Number(x) || 0) * 100) / 100;
const ms = (v) => (typeof v === 'number' ? v : Date.parse(v));

export const walletKey = (account, currency) => `${account}|${String(currency || 'SGD').toUpperCase()}`;

/** Counted in totals: not deleted and not waiting as a possible duplicate. */
export const isLive = (tx) => !!tx && !tx.deleted && !tx.dup_of;

/** v2 fields with defaults, so rows cached before the migration still work. */
export function txType(tx) {
  const t = String(tx.type || '').toLowerCase();
  if (t === 'expense' || t === 'income' || t === 'transfer') return t;
  return tx.direction === 'in' ? 'income' : 'expense';
}
export const txAccount = (tx) => tx.account || 'Spending';
export const txWallet = (tx) => String(tx.wallet_currency || tx.currency || 'SGD').toUpperCase();

/**
 * How much of the wallet's own currency this row moved, before the sign.
 * Spend in the wallet's currency: the amount. A foreign spend from an SGD wallet (YouTrip with no
 * wallet for that currency): the SGD amount, or null while the rate is still missing.
 */
function walletAmount(tx) {
  const cur = String(tx.currency || 'SGD').toUpperCase();
  const wallet = txWallet(tx);
  if (cur === wallet) return Number(tx.amount) || 0;
  if (wallet === 'SGD' && tx.amount_sgd !== '' && tx.amount_sgd !== undefined && tx.amount_sgd !== null) return Number(tx.amount_sgd) || 0;
  return null;
}

/**
 * Cash movement of one transaction per wallet: [{ key, amount }] (signed, wallet currency).
 * Split links never change balances: the money really left and the repayment really arrived.
 */
export function deltas(tx) {
  if (!isLive(tx)) return [];
  const type = txType(tx);
  const from = walletKey(txAccount(tx), txWallet(tx));
  const amt = walletAmount(tx);
  if (type === 'transfer') {
    const out = [];
    if (amt !== null) out.push({ key: from, amount: -amt });
    if (tx.to_account && tx.to_amount !== '' && tx.to_amount !== undefined && tx.to_amount !== null) {
      out.push({ key: walletKey(tx.to_account, tx.to_currency || txWallet(tx)), amount: Number(tx.to_amount) || 0 });
    }
    return out;
  }
  if (amt === null) return [];
  return [{ key: from, amount: type === 'income' ? amt : -amt }];
}

/** The latest anchor for a wallet at or before atMs (strictly before when `before` is true). */
export function latestAnchor(anchors, key, atMs, { before = false } = {}) {
  let best = null;
  for (const a of anchors || []) {
    if (walletKey(a.account, a.currency) !== key) continue;
    const t = ms(a.datetime);
    if (before ? t >= atMs : t > atMs) continue;
    if (!best || t > ms(best.datetime)) best = a;
  }
  return best;
}

/**
 * Balance of one wallet at a moment: the latest anchor at or before it, plus every live
 * transaction after the anchor and up to that moment. With no anchor it starts at 0 (not set).
 * pending counts rows that could not be added yet (foreign spend still waiting for a rate).
 */
export function balanceAt(txs, anchors, key, atMs = Date.now(), opts = {}) {
  const anchor = latestAnchor(anchors, key, atMs, opts);
  const from = anchor ? ms(anchor.datetime) : -Infinity;
  let total = anchor ? Number(anchor.balance) : 0;
  let pending = 0;
  for (const tx of txs || []) {
    const t = ms(tx.datetime);
    if (!(t > from) || t > atMs || !isLive(tx)) continue;
    const ds = deltas(tx);
    for (const d of ds) if (d.key === key) total += d.amount;
    if (!ds.length && txAccount(tx) === key.split('|')[0] && txType(tx) !== 'transfer') pending++;
  }
  return { balance: r2(total), anchor, notSet: !anchor, pending };
}

/** Entered minus computed: positive means you really had more than the app thought. */
export function anchorDiff(txs, anchors, key, entered, atMs = Date.now()) {
  return r2(entered - balanceAt(txs, anchors, key, atMs).balance);
}

/** Every anchor of a wallet, newest first, with how far off the app was just before it. */
export function anchorHistory(txs, anchors, key) {
  const list = (anchors || []).filter((a) => walletKey(a.account, a.currency) === key)
    .sort((a, b) => ms(a.datetime) - ms(b.datetime));
  return list.map((a, i) => {
    if (i === 0) return { ...a, diff: null, first: true };
    const computed = balanceAt(txs, anchors, key, ms(a.datetime), { before: true }).balance;
    return { ...a, diff: r2(Number(a.balance) - computed), first: false };
  }).reverse();
}

export const rateOf = (rates, currency) => (String(currency).toUpperCase() === 'SGD' ? 1 : Number((rates || {})[String(currency).toUpperCase()]) || 0);

/**
 * Every tracked wallet with its balance, and the total in SGD (Savings is not tracked, so it is
 * never in the total). Foreign wallets use the daily rate snapshot, so the total is approximate.
 */
export function overall({ accounts = [], transactions = [], anchors = [], rates = {} }, nowMs = Date.now()) {
  const rows = accounts.filter((a) => a.tracked).map((a) => {
    const key = walletKey(a.account, a.currency);
    const b = balanceAt(transactions, anchors, key, nowMs);
    const rate = rateOf(rates, a.currency);
    return {
      account: a.account,
      currency: a.currency,
      key,
      balance: b.balance,
      notSet: b.notSet,
      pending: b.pending,
      anchorAt: b.anchor ? b.anchor.datetime : '',
      sgd: rate ? r2(b.balance * rate) : null,
      approx: a.currency !== 'SGD',
      noRate: !rate,
    };
  });
  const total = r2(rows.reduce((s, r) => s + (r.sgd || 0), 0));
  return {
    total,
    rows,
    approx: rows.some((r) => r.approx && r.balance !== 0),
    missingRates: rows.filter((r) => r.noRate && r.balance !== 0).map((r) => r.currency),
  };
}

/** Net money moved into Savings by transfers in a date range (YYYY-MM-DD, end exclusive). */
export function savingsMoved(txs, start, end) {
  let net = 0;
  for (const tx of txs || []) {
    if (!isLive(tx) || txType(tx) !== 'transfer') continue;
    const d = String(tx.datetime || '').slice(0, 10);
    if (d < start || d >= end) continue;
    if (tx.to_account === 'Savings') net += Number(tx.to_amount) || 0;
    if (txAccount(tx) === 'Savings') net -= Number(tx.amount) || 0;
  }
  return r2(net);
}

/**
 * The fields that turn a Spending row into a transfer with another account ("Mark as transfer",
 * transfer payee rules). Money out goes to `other`; money in came from it. Same currency both sides.
 */
export function transferPatch(tx, other) {
  const cur = String(tx.currency || 'SGD').toUpperCase();
  const amount = Number(tx.amount);
  if (tx.direction === 'in') {
    return { type: 'transfer', category: '', account: other, wallet_currency: cur, to_account: txAccount(tx), to_currency: cur, to_amount: amount, direction: 'in' };
  }
  return { type: 'transfer', category: '', account: txAccount(tx), wallet_currency: txWallet(tx), to_account: other, to_currency: cur, to_amount: amount, direction: 'out' };
}

/** "Spending → Savings", "YouTrip SGD → YouTrip JPY" for a transfer row. */
export function transferLabel(tx) {
  const name = (account, cur) => (account === 'YouTrip' ? `YouTrip ${cur}` : account);
  return `${name(txAccount(tx), txWallet(tx))} → ${name(tx.to_account || '?', String(tx.to_currency || tx.currency || 'SGD').toUpperCase())}`;
}

// ---------- split repayments ----------
// A friend's repayment (income in the Split category) is linked to the expense(s) it covers.
// Your share = the expense's SGD amount minus what is linked to it. A repayment counts as income
// only for its unlinked part. Balances never change: the full amounts really moved.

const SPLIT = 'Split';

/** SGD value, or null while a foreign amount waits for its rate. */
export function sgdValue(tx) {
  const v = Number(tx.amount_sgd);
  if (tx.amount_sgd !== '' && tx.amount_sgd !== null && tx.amount_sgd !== undefined && Number.isFinite(v)) return v;
  if (!tx.currency || String(tx.currency).toUpperCase() === 'SGD') return Number(tx.amount) || 0;
  return null;
}

export const isSplitRepayment = (tx) => txType(tx) === 'income' && tx.category === SPLIT;
export const isSplitExpense = (tx) => txType(tx) === 'expense';

/**
 * Linked totals per expense and per repayment, counting only links whose two rows both exist
 * and are not deleted (a deleted row pauses its links). Returns { exp, rep, byExpense, byRepayment }.
 */
export function splitIndex(txs, links) {
  const live = new Map();
  for (const t of txs || []) if (t && t.id && !t.deleted) live.set(t.id, t);
  const exp = {};
  const rep = {};
  const byExpense = {};
  const byRepayment = {};
  for (const l of links || []) {
    const e = live.get(l.expense_id);
    const p = live.get(l.repayment_id);
    if (!e || !p) continue;
    const a = Number(l.amount_sgd) || 0;
    exp[l.expense_id] = r2((exp[l.expense_id] || 0) + a);
    rep[l.repayment_id] = r2((rep[l.repayment_id] || 0) + a);
    (byExpense[l.expense_id] = byExpense[l.expense_id] || []).push(l);
    (byRepayment[l.repayment_id] = byRepayment[l.repayment_id] || []).push(l);
  }
  return { exp, rep, byExpense, byRepayment };
}

/** What still counts: your share of an expense, the unlinked part of a repayment, else the SGD value. */
export function effectiveSgd(tx, idx) {
  const v = sgdValue(tx);
  if (v === null || !idx) return v;
  if (isSplitExpense(tx) && idx.exp[tx.id]) return Math.max(0, r2(v - idx.exp[tx.id]));
  if (isSplitRepayment(tx) && idx.rep[tx.id]) return Math.max(0, r2(v - idx.rep[tx.id]));
  return v;
}

/** How much of a repayment is left to link (0 when fully linked), or null while pending. */
export function unlinkedOf(tx, idx) {
  const v = sgdValue(tx);
  return v === null ? null : Math.max(0, r2(v - ((idx && idx.rep[tx.id]) || 0)));
}

/** How much of an expense has not been repaid yet. */
export function unrepaidOf(tx, idx) {
  const v = sgdValue(tx);
  return v === null ? null : Math.max(0, r2(v - ((idx && idx.exp[tx.id]) || 0)));
}

/**
 * A friend sent more than the expenses it pays back: the unlinked rest is kept as income in this
 * category (for example Allowance) instead of waiting in Needs linking. '' when not kept.
 */
export const restCategory = (tx) => (isSplitRepayment(tx) && tx.rest_category ? tx.rest_category : '');

/** Split repayments with something left to link, newest first: the "Needs linking" list. */
export function needsLinking(txs, idx) {
  return (txs || [])
    .filter((t) => !t.deleted && !t.dup_of && isSplitRepayment(t) && !restCategory(t) && (unlinkedOf(t, idx) || 0) > 0.004)
    .sort((a, b) => (a.datetime < b.datetime ? 1 : -1));
}
