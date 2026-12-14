// Milestone 5: the one overall monthly budget. Server (Budgets tab) and web/js/budget.js maths.
const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { makeGas } = require('./helpers/gas');

describe('Budgets tab (server)', () => {
  test('setBudget saves this month, a second save changes the same row, past months are refused', () => {
    const gas = makeGas();
    gas.call('setupSheet');
    const month = gas.call('nowSgtIso').slice(0, 7);
    let res = gas.call('apiSetBudget_', { amount: '600.456' });
    assert.deepEqual(res.budgets, [{ month, amount: 600.46 }]);
    res = gas.call('apiSetBudget_', { amount: 650 });
    assert.deepEqual(res.budgets, [{ month, amount: 650 }]);
    assert.equal(gas.sheet('Budgets').objects().length, 1);
    assert.throws(() => gas.call('apiSetBudget_', { amount: 500, month: '2020-01' }), /Past months keep/);
    assert.throws(() => gas.call('apiSetBudget_', { amount: -1 }), /0 or more/);
    assert.throws(() => gas.call('apiSetBudget_', { amount: '' }), /0 or more/);
    assert.deepEqual(gas.call('apiBootstrap_').budgets, [{ month, amount: 650 }]);
  });

  test('0 means no budget, and is kept as a row (so past months keep theirs)', () => {
    const gas = makeGas();
    gas.call('setupSheet');
    assert.equal(gas.call('apiSetBudget_', { amount: 0 }).budgets[0].amount, 0);
  });
});

describe('budget maths (web)', () => {
  let B;
  before(async () => { B = await import(pathToFileURL(path.join(__dirname, '..', 'web', 'js', 'budget.js')).href); });
  const NOW = Date.parse('2026-12-15T10:00:00+08:00');
  const base = { currency: 'SGD', deleted: false, dup_of: '', account: 'Spending', wallet_currency: 'SGD', direction: 'out', type: 'expense' };
  const tx = (id, date, amount, extra = {}) => ({ ...base, id, datetime: `${date}T12:00:00+08:00`, amount, amount_sgd: amount, ...extra });

  test('the budget carries forward; past months keep theirs; the old allowance stands in before any', () => {
    const budgets = [{ month: '2026-10', amount: 500 }, { month: '2026-12', amount: 600 }];
    assert.equal(B.budgetFor(budgets, '2026-09', 450), 450);
    assert.equal(B.budgetFor(budgets, '2026-10'), 500);
    assert.equal(B.budgetFor(budgets, '2026-11'), 500);
    assert.equal(B.budgetFor(budgets, '2026-12'), 600);
    assert.equal(B.budgetFor(budgets, '2027-03'), 600);
  });

  test('spent, left, days left including today, a day\'s worth', () => {
    const data = { budgets: [{ month: '2026-12', amount: 600 }], transactions: [tx('a', '2026-12-02', 100), tx('b', '2026-12-15', 50), tx('c', '2026-11-30', 999)] };
    const m = B.budgetModel(data, '2026-12', NOW);
    assert.equal(m.spent, 150);
    assert.equal(m.remaining, 450);
    assert.equal(m.daysLeft, 17, '15 to 31 December, today included');
    assert.equal(m.daily, 26.47);
    assert.equal(m.status, 'good');
    assert.equal(m.fraction, 0.75);
  });

  test('statuses: over 50% left good, 20 to 50% warn, under 20% critical, below 0 over', () => {
    assert.equal(B.budgetStatus(100, 51), 'good');
    assert.equal(B.budgetStatus(100, 50), 'warn');
    assert.equal(B.budgetStatus(100, 20), 'warn');
    assert.equal(B.budgetStatus(100, 19.99), 'critical');
    assert.equal(B.budgetStatus(100, 0), 'critical');
    assert.equal(B.budgetStatus(100, -0.01), 'over');
    assert.equal(B.budgetStatus(0, 0), 'none');
  });

  test('overspend: remaining goes negative, no daily allowance, the circle is empty', () => {
    const m = B.budgetModel({ budgets: [{ month: '2026-12', amount: 100 }], transactions: [tx('a', '2026-12-03', 130)] }, '2026-12', NOW);
    assert.equal(m.remaining, -30);
    assert.equal(m.status, 'over');
    assert.equal(m.daily, 0);
    assert.equal(m.fraction, 0);
  });

  test('left out: excluded one-offs, transfers, income, deleted and pending duplicates', () => {
    const data = {
      budgets: [{ month: '2026-12', amount: 600 }],
      transactions: [
        tx('a', '2026-12-02', 40),
        tx('flight', '2026-12-03', 300, { exclude_from_budget: true }),
        tx('t', '2026-12-04', 100, { type: 'transfer', to_account: 'Savings' }),
        tx('in', '2026-12-05', 200, { type: 'income', direction: 'in' }),
        tx('del', '2026-12-06', 70, { deleted: true }),
        tx('dup', '2026-12-07', 40, { dup_of: 'a' }),
      ],
    };
    const m = B.budgetModel(data, '2026-12', NOW);
    assert.equal(m.spent, 40);
    assert.deepEqual(m.excluded.map((t) => t.id), ['flight']);
    assert.equal(m.excludedTotal, 300);
  });

  test('split repayments lower what counts, in the month of the expense', () => {
    const data = {
      budgets: [{ month: '2026-11', amount: 500 }],
      transactions: [tx('dinner', '2026-11-29', 84), tx('r', '2026-12-01', 63, { type: 'income', direction: 'in', category: 'Split' })],
      splitLinks: [{ id: 'l', expense_id: 'dinner', repayment_id: 'r', amount_sgd: 63 }],
    };
    assert.equal(B.budgetModel(data, '2026-11', NOW).spent, 21);
    assert.equal(B.budgetModel(data, '2026-12', NOW).spent, 0, 'the repayment is not spending in December');
  });

  test('month rollover: past months have no days left; foreign spends waiting for a rate are counted apart', () => {
    const data = { budgets: [{ month: '2026-11', amount: 500 }], transactions: [tx('jp', '2026-11-20', 1200, { currency: 'JPY', amount_sgd: '' })] };
    const nov = B.budgetModel(data, '2026-11', NOW);
    assert.equal(nov.daysLeft, 0);
    assert.equal(nov.isPast, true);
    assert.equal(nov.pendingFx, 1);
    assert.equal(nov.spent, 0);
    const jan1 = B.budgetModel(data, '2027-01', Date.parse('2027-01-01T00:05:00+08:00'));
    assert.equal(jan1.daysLeft, 31);
    assert.equal(jan1.budget, 500);
  });

  test('month helpers', () => {
    assert.equal(B.monthKeyAt(Date.parse('2026-12-31T23:30:00+08:00')), '2026-12');
    assert.equal(B.monthKeyAt(Date.parse('2026-12-31T16:30:00Z')), '2027-01', 'Singapore time, not UTC');
    assert.equal(B.addMonths('2026-12', 1), '2027-01');
    assert.equal(B.addMonths('2026-01', -1), '2025-12');
    assert.equal(B.daysInMonth('2028-02'), 29);
    assert.deepEqual(B.pastMonths({ budgets: [{ month: '2026-10', amount: 1 }], transactions: [] }, NOW), ['2026-11', '2026-10']);
  });
});
