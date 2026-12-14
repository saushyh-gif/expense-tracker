// Money logic for v2 balances (web/js/money.js): anchors, wallets, transfers, rates.
const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let m;
before(async () => { m = await import(pathToFileURL(path.join(__dirname, '..', 'web', 'js', 'money.js')).href); });

const at = (iso) => Date.parse(iso);
let n = 0;
const tx = (datetime, amount, extra = {}) => ({
  id: `t${++n}`, datetime, amount, currency: 'SGD', amount_sgd: amount, direction: 'out', type: 'expense', account: 'Spending',
  wallet_currency: extra.currency || 'SGD', deleted: false, dup_of: '', to_account: '', to_currency: '', to_amount: '', ...extra,
});
const anchor = (account, currency, balance, datetime) => ({ id: `a${++n}`, account, currency, balance, datetime, note: '' });
const SP = 'Spending|SGD';

describe('balance from anchors', () => {
  const txs = [
    tx('2026-12-01T10:00:00+08:00', 50), // before the anchor: ignored
    tx('2026-12-05T10:00:00+08:00', 4.5),
    tx('2026-12-06T10:00:00+08:00', 120, { direction: 'in', type: 'income' }),
    tx('2026-12-07T10:00:00+08:00', 10, { deleted: true }),
    tx('2026-12-07T11:00:00+08:00', 10, { dup_of: 't999' }),
    tx('2026-12-20T10:00:00+08:00', 30), // after "now": ignored
  ];
  const anchors = [anchor('Spending', 'SGD', 500, '2026-12-03T09:00:00+08:00')];

  test('latest anchor plus later live transactions only', () => {
    const b = m.balanceAt(txs, anchors, SP, at('2026-12-15T12:00:00+08:00'));
    assert.equal(b.balance, 615.5);
    assert.equal(b.notSet, false);
  });

  test('a newer anchor replaces the old starting point', () => {
    const more = [...anchors, anchor('Spending', 'SGD', 600, '2026-12-05T12:00:00+08:00')];
    assert.equal(m.balanceAt(txs, more, SP, at('2026-12-15T12:00:00+08:00')).balance, 720);
  });

  test('a transaction at exactly the anchor time is already in the anchor', () => {
    const t2 = [tx('2026-12-03T09:00:00+08:00', 9)];
    assert.equal(m.balanceAt(t2, anchors, SP, at('2026-12-15T00:00:00+08:00')).balance, 500);
  });

  test('no anchor: starts at 0 and says not set', () => {
    const b = m.balanceAt(txs, [], SP, at('2026-12-15T12:00:00+08:00'));
    assert.equal(b.notSet, true);
    assert.equal(b.balance, -50 - 4.5 + 120);
  });

  test('"you were off" is entered minus computed', () => {
    const now = at('2026-12-15T12:00:00+08:00');
    assert.equal(m.anchorDiff(txs, anchors, SP, 603.2, now), -12.3);
    assert.equal(m.anchorDiff(txs, anchors, SP, 615.5, now), 0);
  });

  test('history shows each update and how far off the app was just before it', () => {
    const hist = [...anchors, anchor('Spending', 'SGD', 610, '2026-12-10T12:00:00+08:00')];
    const h = m.anchorHistory(txs, hist, SP);
    assert.equal(h.length, 2);
    assert.equal(h[0].balance, 610);
    assert.equal(h[0].diff, -5.5);
    assert.equal(h[1].first, true);
  });

  test('rows cached before the migration (no type/account) still count', () => {
    const old = [{ id: 'x', datetime: '2026-12-05T10:00:00+08:00', amount: 5, currency: 'SGD', amount_sgd: 5, direction: 'in', deleted: false, dup_of: '' }];
    assert.equal(m.balanceAt(old, anchors, SP, at('2026-12-15T00:00:00+08:00')).balance, 505);
  });
});

describe('YouTrip wallets and currencies', () => {
  const now = at('2026-12-15T12:00:00+08:00');
  const anchors = [anchor('YouTrip', 'JPY', 15000, '2026-12-01T09:00:00+08:00'), anchor('YouTrip', 'SGD', 50, '2026-12-01T09:00:00+08:00')];

  test('a JPY spend comes out of the JPY wallet, not SGD', () => {
    const txs = [tx('2026-12-02T11:00:00+08:00', 1200, { currency: 'JPY', amount_sgd: 10.68, account: 'YouTrip' })];
    assert.equal(m.balanceAt(txs, anchors, 'YouTrip|JPY', now).balance, 13800);
    assert.equal(m.balanceAt(txs, anchors, 'YouTrip|SGD', now).balance, 50);
    assert.equal(m.balanceAt(txs, anchors, SP, now).balance, 0);
  });

  test('a foreign spend charged to the SGD wallet uses its SGD amount, or waits for a rate', () => {
    const txs = [
      tx('2026-12-02T11:00:00+08:00', 20, { currency: 'THB', amount_sgd: 0.76, account: 'YouTrip', wallet_currency: 'SGD' }),
      tx('2026-12-03T11:00:00+08:00', 40, { currency: 'THB', amount_sgd: '', account: 'YouTrip', wallet_currency: 'SGD' }),
    ];
    const b = m.balanceAt(txs, anchors, 'YouTrip|SGD', now);
    assert.equal(b.balance, 49.24);
    assert.equal(b.pending, 1);
  });

  test('a transfer moves money between wallets and is neither spending nor income', () => {
    const t = tx('2026-12-04T09:00:00+08:00', 100, { type: 'transfer', to_account: 'YouTrip', to_currency: 'JPY', to_amount: 11200 });
    assert.deepEqual(m.deltas(t), [{ key: SP, amount: -100 }, { key: 'YouTrip|JPY', amount: 11200 }]);
    assert.equal(m.balanceAt([t], anchors, 'YouTrip|JPY', now).balance, 26200);
  });

  test('a transfer to Savings leaves Spending and counts as moved into Savings', () => {
    const t = tx('2026-12-04T09:00:00+08:00', 1000, { type: 'transfer', to_account: 'Savings', to_currency: 'SGD', to_amount: 1000 });
    assert.equal(m.balanceAt([t], [anchor('Spending', 'SGD', 1500, '2026-12-01T00:00:00+08:00')], SP, now).balance, 500);
    assert.equal(m.savingsMoved([t], '2026-12-01', '2027-01-01'), 1000);
  });
});

describe('overall total', () => {
  const accounts = [
    { account: 'Spending', currency: 'SGD', tracked: true, sort: 1 },
    { account: 'YouTrip', currency: 'SGD', tracked: true, sort: 2 },
    { account: 'YouTrip', currency: 'JPY', tracked: true, sort: 3 },
    { account: 'YouTrip', currency: 'KRW', tracked: true, sort: 4 },
    { account: 'YouTrip', currency: 'USD', tracked: false, sort: 5 },
    { account: 'Savings', currency: 'SGD', tracked: false, sort: 6 },
  ];
  const anchors = [
    anchor('Spending', 'SGD', 800, '2026-12-01T00:00:00+08:00'),
    anchor('YouTrip', 'JPY', 10000, '2026-12-01T00:00:00+08:00'),
    anchor('YouTrip', 'KRW', 50000, '2026-12-01T00:00:00+08:00'),
    anchor('YouTrip', 'USD', 100, '2026-12-01T00:00:00+08:00'),
  ];

  test('adds tracked wallets in SGD at the snapshot rate; Savings and hidden wallets are out', () => {
    const o = m.overall({ accounts, transactions: [], anchors, rates: { JPY: 0.0089, USD: 1.34 } }, at('2026-12-15T00:00:00+08:00'));
    assert.deepEqual(o.rows.map((r) => r.key), ['Spending|SGD', 'YouTrip|SGD', 'YouTrip|JPY', 'YouTrip|KRW']);
    assert.equal(o.total, 889);
    assert.equal(o.approx, true);
    assert.deepEqual(o.missingRates, ['KRW'], 'a wallet with no rate is named, not silently counted');
    assert.equal(o.rows.find((r) => r.currency === 'KRW').sgd, null);
    assert.equal(o.rows.find((r) => r.currency === 'SGD' && r.account === 'YouTrip').notSet, true);
  });
});
