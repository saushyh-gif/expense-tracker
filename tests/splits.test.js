// Milestone 4: split repayments. Server guard rails (Splits.js, apiUpdate_) and the web maths
// (money.js shares, stats totals). Shares are derived from links; balances never change.
const { test, describe, before, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const vm = require('node:vm');
const { makeGas } = require('./helpers/gas');

function env() {
  const gas = makeGas();
  gas.call('setupSheet');
  return gas;
}
const add = (gas, tx) => gas.call('apiAdd_', { tx: { datetime: '2026-12-10T12:00:00+08:00', ...tx } }).tx;
const dinner = (gas, amount = 84) => add(gas, { amount, direction: 'out', counterparty: 'DIN TAI FUNG', category: 'Food' });
const repay = (gas, amount, who = 'ALICE') => add(gas, { amount, direction: 'in', counterparty: who, category: 'Split', datetime: '2026-12-11T09:00:00+08:00' });
const link = (gas, rep, exp, amount) => gas.call('apiLinkSplit_', { repayment_id: rep.id, expense_id: exp.id, amount });

describe('linking (server)', () => {
  let gas;
  beforeEach(() => { gas = env(); });

  test('three friends repay one dinner; links are stored, nothing else changes', () => {
    const e = dinner(gas);
    const reps = [repay(gas, 21, 'A'), repay(gas, 21, 'B'), repay(gas, 21, 'C')];
    reps.forEach((r) => link(gas, r, e, 21));
    const links = gas.call('readSplitLinks');
    assert.equal(links.length, 3);
    assert.ok(links.every((l) => /^sl_[0-9a-f]{12}$/.test(l.id) && l.expense_id === e.id && l.amount_sgd === 21));
    const row = gas.sheet('Transactions').objects().find((r) => r.id === e.id);
    assert.equal(Number(row.amount), 84, 'the expense row is not touched');
    assert.equal(gas.call('apiBootstrap_').splitLinks.length, 3);
  });

  test('one repayment can cover two meals', () => {
    const e1 = dinner(gas, 30);
    const e2 = dinner(gas, 20);
    const r = repay(gas, 40);
    link(gas, r, e1, 25);
    link(gas, r, e2, 15);
    const e3 = dinner(gas, 10);
    assert.throws(() => link(gas, r, e3, 1), /Only S\$0\.00 of this repayment is left/);
  });

  test('cannot link more than the repayment or more than the expense', () => {
    const e = dinner(gas, 20);
    const r = repay(gas, 50);
    assert.throws(() => link(gas, r, e, 25), /Only S\$20\.00 of this expense is not repaid/);
    const small = repay(gas, 5);
    assert.throws(() => link(gas, small, e, 6), /Only S\$5\.00 of this repayment/);
    assert.throws(() => link(gas, small, e, 0), /above 0/);
  });

  test('linking the same pair again changes the amount instead of adding a link', () => {
    const e = dinner(gas);
    const r = repay(gas, 30);
    link(gas, r, e, 10);
    link(gas, r, e, 30);
    const links = gas.call('readSplitLinks');
    assert.equal(links.length, 1);
    assert.equal(links[0].amount_sgd, 30);
  });

  test('only Split money in to an expense; not transfers, not other income', () => {
    const e = dinner(gas);
    const salary = add(gas, { amount: 10, direction: 'in', counterparty: 'TUITION', category: 'Allowance' });
    assert.throws(() => link(gas, salary, e, 5), /Split category/);
    const r = repay(gas, 10);
    const t = add(gas, { amount: 10, type: 'transfer', account: 'Spending', to_account: 'Savings' });
    assert.throws(() => link(gas, r, t, 5), /only be linked to an expense/);
  });

  test('links to a deleted row are paused: they free up room, and come back on undo', () => {
    const e1 = dinner(gas, 30);
    const r = repay(gas, 30);
    link(gas, r, e1, 30);
    gas.call('apiDelete_', { id: e1.id });
    const e2 = dinner(gas, 30);
    link(gas, r, e2, 30); // room again while e1 is deleted
    assert.equal(gas.call('readSplitLinks').length, 2, 'the paused link is kept');
  });

  test('unlink, and restore it exactly (Undo)', () => {
    const e = dinner(gas);
    const r = repay(gas, 21);
    const { link: l } = link(gas, r, e, 21);
    const saved = gas.call('readSplitLinks')[0];
    assert.equal(gas.call('apiUnlinkSplit_', { id: l.id }).splitLinks.length, 0);
    const back = gas.call('apiRestoreSplitLinks_', { links: [saved] }).splitLinks;
    assert.deepEqual(back, [saved]);
  });
});

describe('edits that no longer fit the links', () => {
  let gas;
  let e;
  let r1;
  let r2;
  beforeEach(() => {
    gas = env();
    e = dinner(gas, 60);
    r1 = repay(gas, 20, 'A');
    r2 = repay(gas, 20, 'B');
    link(gas, r1, e, 20);
    link(gas, r2, e, 20);
  });

  test('lowering an expense below what is linked is refused, and nothing changes', () => {
    assert.throws(() => gas.call('apiUpdate_', { id: e.id, patch: { amount: 30 } }), /^Error: Linked to split repayments \(S\$40\.00\)|Linked to split repayments \(S\$40\.00\)/);
    assert.equal(Number(gas.sheet('Transactions').objects().find((x) => x.id === e.id).amount), 60);
    assert.equal(gas.call('readSplitLinks').length, 2);
  });

  test('with trimLinks the newest links are trimmed first', () => {
    const res = gas.call('apiUpdate_', { id: e.id, patch: { amount: 30 }, trimLinks: true });
    assert.equal(Number(res.tx.amount), 30);
    const links = gas.call('readSplitLinks');
    const total = links.reduce((s, l) => s + l.amount_sgd, 0);
    assert.ok(total <= 30);
    assert.equal(total, 30);
    assert.equal(res.removedLinks.length, 1);
  });

  test('other edits (payee, notes, a higher amount) are fine', () => {
    gas.call('apiUpdate_', { id: e.id, patch: { counterparty: 'DTF', notes: 'birthday', amount: 70 } });
    assert.equal(gas.call('readSplitLinks').length, 2);
  });

  test('changing a repayment away from Split removes its links only after asking', () => {
    assert.throws(() => gas.call('apiUpdate_', { id: r1.id, patch: { category: 'Allowance' } }), /Changing this removes the links/);
    const res = gas.call('apiUpdate_', { id: r1.id, patch: { category: 'Allowance' }, trimLinks: true });
    assert.equal(res.removedLinks.length, 1);
    assert.equal(gas.call('readSplitLinks').length, 1);
  });

  test('marking a linked expense as a transfer needs the links gone first', () => {
    assert.throws(() => gas.call('apiUpdate_', { id: e.id, patch: { type: 'transfer', to_account: 'Savings' } }), /Linked to split repayments/);
  });

  test('the Split category is still protected', () => {
    assert.throws(() => gas.call('apiDeleteCategory_', { name: 'Split' }), /built in|cannot/i);
  });
});

describe('keeping the rest of a repayment as income (server)', () => {
  let gas;
  beforeEach(() => { gas = env(); });
  const row = (id) => gas.sheet('Transactions').objects().find((r) => r.id === id);
  // A Sheet set up before the column existed.
  const oldSheet = () => {
    const g = makeGas();
    vm.runInContext("TX_HEADERS.splice(TX_HEADERS.indexOf('rest_category'), 1)", g.context);
    g.call('setupSheet');
    vm.runInContext("TX_HEADERS.push('rest_category')", g.context);
    return g;
  };
  const headersOf = (g) => { const tab = g.sheet('Transactions'); return tab.getRange(1, 1, 1, tab.getLastColumn()).getValues()[0]; };

  test('Mum sends S$100 for a S$95.20 dinner: the S$4.80 rest is kept as Allowance', () => {
    const e = dinner(gas, 95.2);
    const r = repay(gas, 100, 'MUM');
    link(gas, r, e, 95.2);
    const res = gas.call('apiUpdate_', { id: r.id, patch: { rest_category: 'Allowance' } });
    assert.equal(res.tx.rest_category, 'Allowance');
    assert.equal(row(r.id).rest_category, 'Allowance');
    assert.equal(row(r.id).amount, 100, 'the amount and the link are untouched');
    assert.equal(gas.call('readSplitLinks').length, 1);
    assert.equal(row(r.id).user_edited, true, 'protected from automated changes');
    gas.call('apiUpdate_', { id: r.id, patch: { rest_category: '' } });
    assert.equal(row(r.id).rest_category, '', 'undo puts it back in Needs linking');
  });

  test('only an income category other than Split', () => {
    const r = repay(gas, 100);
    assert.throws(() => gas.call('apiUpdate_', { id: r.id, patch: { rest_category: 'Food' } }), /income category other than Split/);
    assert.throws(() => gas.call('apiUpdate_', { id: r.id, patch: { rest_category: 'Split' } }), /income category other than Split/);
    assert.throws(() => gas.call('apiUpdate_', { id: r.id, patch: { rest_category: 'Nope' } }), /income category other than Split/);
  });

  test('cleared when the row stops being a Split repayment', () => {
    const r = repay(gas, 100);
    gas.call('apiUpdate_', { id: r.id, patch: { rest_category: 'Allowance' } });
    gas.call('apiUpdate_', { id: r.id, patch: { category: 'Allowance' } });
    assert.equal(row(r.id).rest_category, '');
    const e = dinner(gas, 20);
    gas.call('apiUpdate_', { id: e.id, patch: { rest_category: 'Allowance' } });
    assert.equal(row(e.id).rest_category, '', 'never on an expense');
  });

  test('a Sheet without the column gets it on the first save, appended at the end', () => {
    gas = oldSheet();
    assert.equal(headersOf(gas).indexOf('rest_category'), -1);
    const r = repay(gas, 100);
    gas.call('apiUpdate_', { id: r.id, patch: { rest_category: 'Allowance' } });
    assert.equal(headersOf(gas)[headersOf(gas).length - 1], 'rest_category');
    assert.equal(row(r.id).rest_category, 'Allowance');
  });

  test('Summary: the rest counts under its category, and the Split row leaves it out', () => {
    gas.call('buildSummary');
    const rows = gas.sheet('Summary').getDataRange().getValues();
    const allowance = rows.filter((r) => r[0] === 'Allowance').pop()[1];
    const L = vm.runInContext('headerMap_(tab_(TABS.tx)).rest_category.letter', gas.context);
    const R = `Transactions!$${L}:$${L}`;
    assert.ok(allowance.includes(`SUMIFS(Transactions!$Q:$Q,Transactions!$G:$G,"Split"`), 'adds Split repayments kept as Allowance');
    assert.ok(allowance.includes(`${R},$A`), 'matched by rest_category');
    assert.ok(allowance.includes('IF(IFERROR(VLOOKUP(SplitLinks!$C$2:$C'), 'their links come off by the kept category');
    const split = rows.filter((r) => r[0] === 'Split').pop()[1];
    assert.ok(split.includes(`${R},""`), 'the Split row counts only repayments not kept');
    const food = rows.find((r) => r[0] === 'Food')[1];
    assert.ok(!food.includes(R), 'spending rows are unchanged');
  });

  test('the version 5 upgrade adds the column to an older Sheet', () => {
    gas = oldSheet();
    gas.call('setConfigValue', 'summary_version', 4);
    assert.equal(gas.call('ensureSummaryCurrent_', gas.call('readConfig')), true);
    assert.equal(headersOf(gas)[headersOf(gas).length - 1], 'rest_category');
    const allowance = gas.sheet('Summary').getDataRange().getValues().filter((r) => r[0] === 'Allowance').pop()[1];
    assert.ok(allowance.includes('"Split"'), 'the rebuilt Summary uses the new column');
  });
});

describe('web: your share', () => {
  let m;
  let stats;
  before(async () => {
    const dir = path.join(__dirname, '..', 'web', 'js');
    m = await import(pathToFileURL(path.join(dir, 'money.js')).href);
    stats = await import(pathToFileURL(path.join(dir, 'stats.js')).href);
  });
  const base = { currency: 'SGD', deleted: false, dup_of: '', account: 'Spending', wallet_currency: 'SGD' };
  const data = () => {
    const txs = [
      { ...base, id: 'e1', datetime: '2026-12-03T19:30:00+08:00', amount: 84, amount_sgd: 84, direction: 'out', type: 'expense', category: 'Food' },
      { ...base, id: 'r1', datetime: '2026-12-03T21:00:00+08:00', amount: 21, amount_sgd: 21, direction: 'in', type: 'income', category: 'Split' },
      { ...base, id: 'r2', datetime: '2026-12-03T21:05:00+08:00', amount: 21, amount_sgd: 21, direction: 'in', type: 'income', category: 'Split' },
      { ...base, id: 'r3', datetime: '2026-12-04T08:00:00+08:00', amount: 30, amount_sgd: 30, direction: 'in', type: 'income', category: 'Split' },
      { ...base, id: 'e2', datetime: '2026-11-28T20:00:00+08:00', amount: 120, amount_sgd: 120, direction: 'out', type: 'expense', category: 'Food' },
    ];
    const links = [
      { id: 'l1', expense_id: 'e1', repayment_id: 'r1', amount_sgd: 21 },
      { id: 'l2', expense_id: 'e1', repayment_id: 'r2', amount_sgd: 21 },
      { id: 'l3', expense_id: 'e2', repayment_id: 'r3', amount_sgd: 20 },
    ];
    return { txs, links };
  };

  test('shares and unlinked parts', () => {
    const { txs, links } = data();
    const idx = m.splitIndex(txs, links);
    assert.equal(m.effectiveSgd(txs[0], idx), 42);
    assert.equal(m.effectiveSgd(txs[1], idx), 0, 'a fully linked repayment is not income');
    assert.equal(m.unlinkedOf(txs[3], idx), 10);
    assert.equal(m.effectiveSgd(txs[3], idx), 10);
    assert.deepEqual(m.needsLinking(txs, idx).map((t) => t.id), ['r3']);
  });

  test('a repayment whose rest is kept as income leaves Needs linking but still counts as income', () => {
    const { txs, links } = data();
    txs[3].rest_category = 'Allowance';
    const idx = m.splitIndex(txs, links);
    assert.deepEqual(m.needsLinking(txs, idx).map((t) => t.id), []);
    assert.equal(m.restCategory(txs[3]), 'Allowance');
    assert.equal(m.unlinkedOf(txs[3], idx), 10);
    assert.equal(stats.summarize(txs, '2026-12-01', '2027-01-01', idx).income, 10);
    assert.equal(m.restCategory({ ...txs[3], category: 'Food', type: 'expense', direction: 'out' }), '', 'only on Split repayments');
  });

  test('spending is counted in the expense month; repayments only for their unlinked part', () => {
    const { txs, links } = data();
    const idx = m.splitIndex(txs, links);
    const dec = stats.summarize(txs, '2026-12-01', '2027-01-01', idx);
    assert.equal(dec.spent, 42);
    assert.equal(dec.income, 10, 'only the unlinked S$10 of r3 is income');
    const nov = stats.summarize(txs, '2026-11-01', '2026-12-01', idx);
    assert.equal(nov.spent, 100, 'a December repayment lowers November spending');
    assert.equal(stats.summarize(txs, '2026-12-01', '2027-01-01').spent, 84, 'without links nothing changes');
  });

  test('deleting a repayment pauses its link; deleting it back restores the share', () => {
    const { txs, links } = data();
    txs[1].deleted = true;
    let idx = m.splitIndex(txs, links);
    assert.equal(m.effectiveSgd(txs[0], idx), 63);
    txs[1].deleted = false;
    idx = m.splitIndex(txs, links);
    assert.equal(m.effectiveSgd(txs[0], idx), 42);
  });

  test('balances use the full amounts: splits never move money', () => {
    const { txs } = data();
    const anchors = [{ account: 'Spending', currency: 'SGD', balance: 500, datetime: '2026-11-01T00:00:00+08:00' }];
    // 500 - 84 + 21 + 21 + 30 - 120, links or not
    assert.equal(m.balanceAt(txs, anchors, 'Spending|SGD', Date.parse('2026-12-15T00:00:00+08:00')).balance, 368);
  });

  test('a share never goes below zero, even with odd data', () => {
    const { txs } = data();
    const idx = m.splitIndex(txs, [{ id: 'x', expense_id: 'e1', repayment_id: 'r3', amount_sgd: 999 }]);
    assert.equal(m.effectiveSgd(txs[0], idx), 0);
    assert.equal(m.effectiveSgd(txs[3], idx), 0);
  });
});
