// Milestone 6: the spending donut and cash flow maths (web/js/charts.js).
const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

describe('charts', () => {
  let C;
  before(async () => { C = await import(pathToFileURL(path.join(__dirname, '..', 'web', 'js', 'charts.js')).href); });
  const base = { currency: 'SGD', deleted: false, dup_of: '', account: 'Spending', wallet_currency: 'SGD', direction: 'out', type: 'expense', category: 'Food' };
  const tx = (id, date, amount, extra = {}) => ({ ...base, id, datetime: `${date}T12:00:00+08:00`, amount, amount_sgd: amount, ...extra });
  const inc = (id, date, amount, extra = {}) => tx(id, date, amount, { type: 'income', direction: 'in', category: 'Allowance', ...extra });

  test('spending by category: shares, largest first, uncategorised kept apart', () => {
    const data = { transactions: [tx('a', '2026-12-01', 30), tx('b', '2026-12-02', 10, { category: 'Grab' }), tx('c', '2026-12-03', 60, { category: '' })] };
    const ct = C.categoryTotals(data, '2026-12-01', '2026-12-31');
    assert.equal(ct.total, 100);
    assert.deepEqual(ct.rows.map((r) => [r.category, r.amount, r.share]), [['', 60, 0.6], ['Food', 30, 0.3], ['Grab', 10, 0.1]]);
  });

  test('spending by category leaves out transfers, income, deleted, duplicates and other dates; counts excluded one-offs', () => {
    const data = {
      transactions: [
        tx('a', '2026-12-01', 30),
        tx('t', '2026-12-02', 100, { type: 'transfer', to_account: 'Savings', category: '' }),
        inc('i', '2026-12-02', 300),
        tx('d', '2026-12-03', 5, { deleted: true }),
        tx('u', '2026-12-03', 30, { dup_of: 'a' }),
        tx('old', '2026-11-30', 99),
        tx('flight', '2026-12-04', 200, { category: 'Travel', exclude_from_budget: true }),
      ],
    };
    const ct = C.categoryTotals(data, '2026-12-01', '2026-12-31');
    assert.equal(ct.total, 230);
    assert.equal(C.categoryTotals(data).total, 329, 'all time');
  });

  test('split repayments shrink the category to your share', () => {
    const data = {
      transactions: [tx('dinner', '2026-12-05', 84), inc('r', '2026-12-06', 63, { category: 'Split' })],
      splitLinks: [{ id: 'l', expense_id: 'dinner', repayment_id: 'r', amount_sgd: 63 }],
    };
    assert.equal(C.categoryTotals(data, '2026-12-01', '2026-12-31').total, 21);
  });

  test('week buckets: 1-7, 8-14, 15-21, 22-28, then the rest; February has four', () => {
    assert.deepEqual(C.weekBuckets('2026-12').map((w) => w.label), ['Dec 1-7', 'Dec 8-14', 'Dec 15-21', 'Dec 22-28', 'Dec 29-31']);
    assert.equal(C.weekBuckets('2026-02').length, 4);
    assert.deepEqual(C.weekBuckets('2028-02').map((w) => w.short).slice(-1), ['29']);
  });

  test('cash flow: in, out, net and weekly buckets; transfers never count', () => {
    const data = {
      transactions: [
        inc('mum', '2026-12-01', 300),
        tx('a', '2026-12-07', 20),
        tx('b', '2026-12-08', 15),
        tx('c', '2026-12-31', 5),
        tx('t', '2026-12-10', 100, { type: 'transfer', to_account: 'Savings' }),
        tx('jp', '2026-12-11', 1200, { currency: 'JPY', amount_sgd: '' }),
      ],
    };
    const cf = C.cashflow(data, '2026-12');
    assert.equal(cf.inflow, 300);
    assert.equal(cf.outflow, 40);
    assert.equal(cf.net, 260);
    assert.equal(cf.pendingFx, 1);
    assert.deepEqual(cf.weeks.map((w) => [w.inflow, w.outflow]), [[300, 20], [0, 15], [0, 0], [0, 0], [0, 5]]);
  });

  test('cash flow with splits: expense counts your share on its date, a linked repayment is not income', () => {
    const data = {
      transactions: [tx('dinner', '2026-11-29', 84), inc('r', '2026-12-01', 70, { category: 'Split' })],
      splitLinks: [{ id: 'l', expense_id: 'dinner', repayment_id: 'r', amount_sgd: 63 }],
    };
    const nov = C.cashflow(data, '2026-11');
    const dec = C.cashflow(data, '2026-12');
    assert.equal(nov.outflow, 21);
    assert.equal(dec.inflow, 7, 'only the unlinked S$7 is income');
  });

  test('last 6 months, oldest first, across a year end', () => {
    const data = { transactions: [inc('a', '2026-08-02', 300), tx('b', '2027-01-03', 12)] };
    const m = C.monthlyFlows(data, '2027-01', 6);
    assert.deepEqual(m.map((x) => x.month), ['2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01']);
    assert.equal(m[0].inflow, 300);
    assert.equal(m[5].outflow, 12);
    assert.equal(m[5].net, -12);
  });

  test('category colours: original colours get the checked palette, your own picks are kept', () => {
    assert.equal(C.catColour({ name: 'Food', colour: '#F97316' }), 'var(--c1)');
    assert.equal(C.catColour({ name: 'Grab', colour: '#0f9d9a' }), 'var(--c9)');
    assert.equal(C.catColour({ name: 'Food', colour: '#123456' }), '#123456');
    assert.equal(C.catColour({ name: 'Grab', colour: '#3B82F6' }), 'var(--c9)', 'an old swatch takes the slot, so Grab is not Food blue');
    assert.equal(C.catColour({ name: 'Allowance', colour: '#0EA5E9' }), '#0EA5E9', 'no slot: kept');
    assert.equal(C.catColour({ name: 'Pets', colour: '#ee7fac' }), 'var(--c5)', 'palette picks follow dark mode');
    assert.equal(C.catColour({ name: 'Other', colour: '#6B7280' }), 'var(--c-other)');
    assert.equal(C.catColour(null), 'var(--uncat)');
  });

  test('axis maximum', () => {
    assert.equal(C.niceMax(0), 10);
    assert.equal(C.niceMax(340), 500);
    assert.equal(C.niceMax(1000), 1000);
    assert.equal(C.niceMax(1001), 2000);
  });
});
