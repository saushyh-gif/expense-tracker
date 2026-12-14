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
