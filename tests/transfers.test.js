// Milestone 3: transfers between your own accounts. Server (API, rules, ingestion, Summary)
// and the web side (totals, Inbox, filters, the "Mark as transfer" patch).
const { test, describe, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { makeGas } = require('./helpers/gas');

function env() {
  const gas = makeGas();
  gas.call('setupSheet');
  return gas;
}
const rowsOf = (gas) => gas.sheet('Transactions').objects();
const add = (gas, tx, extra = {}) => gas.call('apiAdd_', { tx: { datetime: '2026-12-10T12:00:00+08:00', ...tx }, ...extra }).tx;

describe('adding transfers', () => {
  let gas;
  beforeEach(() => { gas = env(); });

  test('Spending to Savings: a transfer with no category, same amount arrives', () => {
    const t = add(gas, { amount: 100, type: 'transfer', account: 'Spending', wallet_currency: 'SGD', to_account: 'Savings', to_currency: 'SGD', category: 'Food' });
    assert.equal(t.type, 'transfer');
    assert.equal(t.category, '', 'transfers never carry a category');
    assert.equal(t.direction, 'out');
    assert.equal(t.to_account, 'Savings');
    assert.equal(Number(t.to_amount), 100);
  });

  test('Savings to Spending is money in', () => {
    const t = add(gas, { amount: 40, type: 'transfer', account: 'Savings', wallet_currency: 'SGD', to_account: 'Spending', to_currency: 'SGD' });
    assert.equal(t.direction, 'in');
  });

  test('across currencies the amount that arrived is required and kept', () => {
    const base = { amount: 100, currency: 'SGD', type: 'transfer', account: 'YouTrip', wallet_currency: 'SGD', to_account: 'YouTrip', to_currency: 'JPY' };
    assert.throws(() => add(gas, base), /amount that arrived in JPY/);
    const t = add(gas, { ...base, to_amount: 11250 });
    assert.equal(Number(t.to_amount), 11250);
    assert.equal(t.to_currency, 'JPY');
    assert.equal(Number(t.amount_sgd), 100);
  });

  test('refuses the same wallet on both sides and unknown accounts', () => {
    assert.throws(() => add(gas, { amount: 5, type: 'transfer', account: 'Spending', to_account: 'Spending' }), /two different/);
    assert.throws(() => add(gas, { amount: 5, type: 'transfer', account: 'Spending', to_account: 'Bank' }), /Account must be/);
    assert.throws(() => add(gas, { amount: 5, type: 'transfer', account: 'Spending' }), /where the money went/);
    assert.throws(() => add(gas, { amount: 5, type: 'loan' }), /Type must be/);
  });
});

describe('Mark as transfer (editing)', () => {
  test('an expense becomes a transfer and back, fields kept in step', () => {
    const gas = env();
    const t = add(gas, { amount: 100, direction: 'out', counterparty: 'TRANSFER TO 5879', category: 'Other' });
    let row = gas.call('apiUpdate_', { id: t.id, patch: { type: 'transfer', to_account: 'Savings' } }).tx;
    assert.equal(row.type, 'transfer');
    assert.equal(row.category, '');
    assert.equal(Number(row.to_amount), 100);
    assert.equal(row.to_currency, 'SGD');
    assert.equal(row.user_edited, true);
    row = gas.call('apiUpdate_', { id: t.id, patch: { type: 'expense', category: 'Food' } }).tx;
    assert.equal(row.type, 'expense');
    assert.equal(row.to_account, '');
    assert.equal(row.to_amount, '');
    assert.equal(row.direction, 'out');
  });

  test('marking without saying where it went is refused and changes nothing', () => {
    const gas = env();
    const t = add(gas, { amount: 9, direction: 'out', counterparty: 'X', category: 'Food' });
    assert.throws(() => gas.call('apiUpdate_', { id: t.id, patch: { type: 'transfer' } }), /where the money went/);
    assert.equal(rowsOf(gas)[0].category, 'Food');
  });
});

describe('transfer payee rules', () => {
  test('a transfer rule turns waiting rows into transfers, both directions, and leaves categorised rows alone', () => {
    const gas = env();
    add(gas, { amount: 100, direction: 'out', counterparty: 'TRANSFER TO 5879' });
    add(gas, { amount: 30, direction: 'in', counterparty: 'TRANSFER TO 5879' });
    add(gas, { amount: 7, direction: 'out', counterparty: 'TRANSFER TO 5879 X', category: 'Food' });
    const res = gas.call('apiSaveRule_', { pattern: 'TRANSFER TO 5879', type: 'transfer', to_account: 'Savings' });
    assert.equal(res.applied, 2);
    const rule = res.rules.find((r) => r.pattern === 'TRANSFER TO 5879');
    assert.equal(rule.type, 'transfer');
    assert.equal(rule.to_account, 'Savings');
    const [out, inn, food] = rowsOf(gas);
    assert.equal(out.type, 'transfer');
    assert.equal(out.account, 'Spending');
    assert.equal(out.to_account, 'Savings');
    assert.equal(inn.type, 'transfer');
    assert.equal(inn.account, 'Savings');
    assert.equal(inn.to_account, 'Spending');
    assert.equal(food.type, 'expense');
    assert.equal(food.category, 'Food');
  });

  test('new rows matching a transfer rule arrive as transfers (ingestion path)', () => {
    const gas = env();
    gas.call('apiSaveRule_', { pattern: 'TRANSFER TO 5879', type: 'transfer', to_account: 'Savings' });
    const res = gas.call('insertTransaction_', { amount: 250, direction: 'out', counterparty: 'TRANSFER TO 5879', source: 'dbs_fast_out', ref: 'FT1', datetime: '2026-12-11T09:00:00+08:00' });
    assert.equal(res.status, 'added');
    assert.equal(res.tx.type, 'transfer');
    assert.equal(res.tx.to_account, 'Savings');
    assert.equal(res.tx.category, '');
    assert.equal(gas.call('matchCategory', 'TRANSFER TO 5879', gas.call('readRules'), 'out'), '', 'a transfer rule gives no category');
  });

  test('a transfer rule needs a real account', () => {
    const gas = env();
    assert.throws(() => gas.call('apiSaveRule_', { pattern: 'X', type: 'transfer', to_account: 'Moon' }), /Pick the account/);
  });

  test('"Always treat this payee as a transfer" saves a transfer rule', () => {
    const gas = env();
    const res = gas.call('apiAdd_', {
      tx: { amount: 60, counterparty: 'TRANSFER TO 5879', type: 'transfer', account: 'Spending', to_account: 'Savings', datetime: '2026-12-10T12:00:00+08:00' },
      rememberCategory: true,
    });
    assert.equal(res.rule.type, 'transfer');
    assert.equal(res.rule.to_account, 'Savings');
    assert.ok(gas.call('readRules').find((r) => r.type === 'transfer' && r.to_account === 'Savings'));
  });

  test('a category rule still works and replaces an old transfer rule for the same payee', () => {
    const gas = env();
    gas.call('apiSaveRule_', { pattern: 'ABC', type: 'transfer', to_account: 'Savings' });
    const rules = gas.call('apiSaveRule_', { pattern: 'ABC', category: 'Food' }).rules.filter((r) => r.pattern === 'ABC');
    assert.equal(rules.length, 1);
    assert.equal(rules[0].category, 'Food');
    assert.equal(rules[0].type, undefined);
  });
});

describe('Summary leaves transfers out', () => {
  test('SUMIFS formulas skip type transfer, and the 5-minute job rebuilds an old Summary once', () => {
    const gas = env();
    gas.call('buildSummary');
    assert.match(JSON.stringify(gas.sheet('Summary').getDataRange().getValues()), /<>transfer/);
    assert.equal(gas.call('ensureSummaryCurrent_', gas.call('readConfig')), false, 'already current');
    gas.call('setConfigValue', 'summary_version', 1);
    assert.equal(gas.call('ensureSummaryCurrent_', gas.call('readConfig')), true);
    assert.equal(gas.call('ensureSummaryCurrent_', gas.call('readConfig')), false, 'only once');
  });
});

describe('web: transfers are not spending', () => {
  let stats;
  let money;
  before(async () => {
    const dir = path.join(__dirname, '..', 'web', 'js');
    stats = await import(pathToFileURL(path.join(dir, 'stats.js')).href);
    money = await import(pathToFileURL(path.join(dir, 'money.js')).href);
  });
  const base = { currency: 'SGD', deleted: false, dup_of: '', datetime: '2026-12-10T12:00:00+08:00', account: 'Spending', wallet_currency: 'SGD' };
  const list = () => [
    { ...base, id: 'a', amount: 10, amount_sgd: 10, direction: 'out', type: 'expense', category: 'Food' },
    { ...base, id: 'b', amount: 100, amount_sgd: 100, direction: 'out', type: 'transfer', category: '', to_account: 'Savings', to_currency: 'SGD', to_amount: 100 },
    { ...base, id: 'c', amount: 50, amount_sgd: 50, direction: 'in', type: 'transfer', category: '', account: 'Savings', to_account: 'Spending', to_currency: 'SGD', to_amount: 50 },
    { ...base, id: 'd', amount: 20, amount_sgd: 20, direction: 'in', category: 'Allowance' },
  ];

  test('month totals, day totals and the Inbox ignore transfers', () => {
    const s = stats.summarize(list(), '2026-12-01', '2027-01-01');
    assert.equal(s.spent, 10);
    assert.equal(s.income, 20);
    const day = stats.groupByDay(list())[0];
    assert.equal(day.spent, 10);
    assert.equal(day.income, 20);
    assert.deepEqual(stats.needsCategory(list()).map((t) => t.id), []);
    assert.deepEqual(stats.filterTx(list(), { category: '__none__' }).map((t) => t.id), []);
  });

  test('the Transfers filter, with older rows typed from their direction', () => {
    assert.deepEqual(stats.filterTx(list(), { type: 'transfer' }).map((t) => t.id), ['b', 'c']);
    assert.deepEqual(stats.filterTx(list(), { type: 'income' }).map((t) => t.id), ['d']);
    assert.deepEqual(stats.filterTx(list(), { type: 'expense' }).map((t) => t.id), ['a']);
  });

  test('balances: a transfer moves money between wallets and changes no total', () => {
    const txs = list();
    const anchors = [{ account: 'Spending', currency: 'SGD', balance: 500, datetime: '2026-12-01T00:00:00+08:00' }];
    const now = Date.parse('2026-12-15T00:00:00+08:00');
    // 500 - 10 food - 100 to Savings + 50 from Savings + 20 allowance
    assert.equal(money.balanceAt(txs, anchors, 'Spending|SGD', now).balance, 460);
  });

  test('transferPatch: money out goes to the account, money in comes from it', () => {
    const out = money.transferPatch({ amount: 100, currency: 'SGD', direction: 'out', account: 'Spending' }, 'Savings');
    assert.deepEqual(out, { type: 'transfer', category: '', account: 'Spending', wallet_currency: 'SGD', to_account: 'Savings', to_currency: 'SGD', to_amount: 100, direction: 'out' });
    const inn = money.transferPatch({ amount: 30, currency: 'SGD', direction: 'in' }, 'Savings');
    assert.equal(inn.account, 'Savings');
    assert.equal(inn.to_account, 'Spending');
    assert.equal(money.transferLabel(out), 'Spending → Savings');
    assert.equal(money.transferLabel({ account: 'YouTrip', wallet_currency: 'SGD', to_account: 'YouTrip', to_currency: 'JPY' }), 'YouTrip SGD → YouTrip JPY');
  });
});
