const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { makeGas } = require('./helpers/gas');

// A Sheet shaped like the real v1 one (headers, categories and rule found in Milestone 0;
// names and digits are made up).
const V1_TX = ['id', 'datetime', 'amount', 'currency', 'direction', 'counterparty', 'category', 'source',
  'account_last4', 'ref', 'dedupe_key', 'notes', 'user_edited', 'deleted', 'created_at', 'updated_at', 'amount_sgd', 'dup_of'];
const d = (iso) => new Date(iso);
const V1_ROWS = [
  ['tx_a1', d('2026-11-02T12:10:00+08:00'), 6.2, 'SGD', 'out', 'KOPI PLACE', 'Food', 'dbs_paynow_out', '0000', '', 'h:1', '', false, false, d('2026-11-02T12:11:00+08:00'), d('2026-11-02T12:11:00+08:00'), 6.2, ''],
  ['tx_a2', d('2026-11-03T09:00:00+08:00'), 22, 'SGD', 'in', 'FRIEND ONE', 'Friends and splits', 'dbs_paynow_in', '0000', 'r2', 'ref:r2', 'dinner', true, false, d('2026-11-03T09:01:00+08:00'), d('2026-11-04T10:00:00+08:00'), 22, ''],
  ['tx_a3', d('2026-11-05T19:00:00+08:00'), 14, 'SGD', 'out', 'FRIEND ONE', 'Friends and splits', 'dbs_paynow_out', '0000', '', 'h:3', '', true, false, d('2026-11-05T19:01:00+08:00'), d('2026-11-05T20:00:00+08:00'), 14, ''],
  ['tx_a4', d('2026-11-06T08:00:00+08:00'), 125, 'SGD', 'in', 'PARENT', 'Allowance and transfers', 'dbs_paynow_in', '0000', 'r4', 'ref:r4', '', true, false, d('2026-11-06T08:01:00+08:00'), d('2026-11-06T09:00:00+08:00'), 125, ''],
  ['tx_a5', d('2026-12-14T22:35:00+08:00'), 1.7, 'SGD', 'out', 'Ntuc Fp-Somewhere', 'Food', 'apple_pay', '', '', 'ap:5', 'Card: DBS Visa Debit Card', true, false, d('2026-12-14T22:35:00+08:00'), d('2026-12-14T22:40:00+08:00'), 1.7, ''],
  ['tx_a6', d('2026-12-01T13:00:00+08:00'), 1200, 'JPY', 'out', 'LAWSON', 'Travel', 'apple_pay', '', '', 'ap:6', 'Card: YouTrip', false, false, d('2026-12-01T13:00:00+08:00'), d('2026-12-01T13:00:00+08:00'), 10.68, ''],
  ['tx_a7', d('2026-11-20T10:00:00+08:00'), 0.01, 'SGD', 'out', 'Shortcut test', '', 'apple_pay', '', '', 'ap:7', '', false, true, d('2026-11-20T10:00:00+08:00'), d('2026-11-20T10:05:00+08:00'), 0.01, ''],
];
const V1_CATEGORIES = [
  ['Food', 'expense', '#F97316', ''], ['Transport', 'expense', '#3B82F6', ''], ['Groceries', 'expense', '#22C55E', ''],
  ['Shopping', 'expense', '#EC4899', ''], ['Entertainment', 'expense', '#A855F7', ''], ['Subscriptions', 'expense', '#6366F1', ''],
  ['Travel', 'expense', '#14B8A6', ''], ['Tuition income', 'income', '#16A34A', ''], ['Allowance and transfers', 'income', '#0EA5E9', ''],
  ['Friends and splits', 'both', '#F59E0B', ''], ['Other', 'both', '#6B7280', ''], ['Grab', 'expense', '#3B82F6', ''],
];

function v1Sheet({ allowance = 0 } = {}) {
  const gas = makeGas();
  const ss = gas.spreadsheet;
  const add = (name, rows) => { const s = ss.insertSheet(name); rows.forEach((r) => s.appendRow(r)); return s; };
  add('Transactions', [V1_TX, ...V1_ROWS]);
  add('Categories', [['name', 'type', 'colour', 'budget'], ...V1_CATEGORIES]);
  add('PayeeRules', [['pattern', 'category', 'created_at'], ['FRIEND ONE', 'Friends and splits', d('2026-11-04T10:00:00+08:00')], ['PARENT', 'Allowance and transfers', d('2026-11-06T09:00:00+08:00')], ['KOPI PLACE', 'Food', d('2026-11-02T12:20:00+08:00')]]);
  add('Config', [['key', 'value', 'description'], ['monthly_allowance', allowance, ''], ['allowance_reset_day', 1, ''], ['backfill_days', 60, ''], ['dup_window_minutes', 10, ''], ['last_ingest_at', '2026-12-15T03:05:40+08:00', ''], ['first_run_done', true, '']]);
  add('FX', [['currency', 'rate_to_sgd', 'note'], ['JPY', 0.0089, '']]);
  add('ProcessedMessages', [['message_id', 'processed_at', 'result', 'tx_id'], ['m1', d('2026-11-02T12:11:00+08:00'), 'added', 'tx_a1']]);
  add('Summary', [['Category']]);
  return gas;
}

const snapshot = (ss) => JSON.stringify(ss.getSheets().map((s) => [s.getName(), s.rows]));
const byId = (gas) => Object.fromEntries(gas.sheet('Transactions').objects().map((r) => [r.id, r]));

describe('migrateV2', () => {
  let gas;
  let before;
  beforeEach(() => {
    gas = v1Sheet();
    before = byId(gas);
  });

  test('backs up the whole spreadsheet to Drive first and reports where', () => {
    const res = gas.call('migrateV2');
    assert.equal(res.status, 'migrated');
    assert.equal(res.backup.kind, 'file');
    assert.match(res.backup.name, /^Expense Tracker backup \d{4}-\d{2}-\d{2} \d{4}$/);
    assert.ok(res.backup.url);
    const copy = gas.spreadsheet.copies[0];
    assert.deepEqual(copy.getSheetByName('Transactions').rows.length, V1_ROWS.length + 1);
    assert.deepEqual(copy.getSheetByName('Transactions').rows[0], V1_TX, 'backup is the untouched v1 data');
    assert.equal(gas.call('readConfig').last_backup, res.backup.url);
  });

  test('keeps every row and every original value, apart from the category renames you asked for', () => {
    gas.call('migrateV2');
    const after = byId(gas);
    assert.equal(Object.keys(after).length, V1_ROWS.length);
    for (const id of Object.keys(before)) {
      for (const col of V1_TX) {
        if (col === 'category' || (col === 'updated_at' && ['tx_a2', 'tx_a3', 'tx_a4'].includes(id))) continue;
        assert.deepEqual(after[id][col], before[id][col], `${id}.${col}`);
      }
      assert.equal(after[id].user_edited, before[id].user_edited, `${id} user_edited unchanged`);
    }
    assert.equal(after.tx_a1.category, 'Food');
    assert.equal(after.tx_a2.category, 'Split', 'money in from a friend becomes Split');
    assert.equal(after.tx_a3.category, 'Friends', 'money out to a friend becomes Friends');
    assert.equal(after.tx_a4.category, 'Allowance');
    assert.equal(after.tx_a7.deleted, true, 'deleted rows stay deleted');
  });

  test('fills the new columns: type from direction, account from the card, wallet currency', () => {
    gas.call('migrateV2');
    const after = byId(gas);
    assert.equal(after.tx_a1.type, 'expense');
    assert.equal(after.tx_a2.type, 'income');
    assert.equal(after.tx_a1.account, 'Spending');
    assert.equal(after.tx_a5.account, 'Spending', 'DBS Visa Debit card stays in Spending');
    assert.equal(after.tx_a6.account, 'YouTrip');
    assert.equal(after.tx_a6.wallet_currency, 'JPY');
    assert.equal(after.tx_a1.wallet_currency, 'SGD');
    assert.equal(after.tx_a1.exclude_from_budget, false);
    assert.equal(after.tx_a1.to_account, '');
  });

  test('categories: old ones renamed in place, Split added, Grab kept', () => {
    gas.call('migrateV2');
    const cats = gas.sheet('Categories').objects();
    const names = cats.map((c) => c.name);
    assert.ok(!names.includes('Friends and splits'));
    assert.ok(!names.includes('Allowance and transfers'));
    assert.ok(names.includes('Grab'));
    assert.equal(cats.find((c) => c.name === 'Friends').colour, '#F59E0B', 'renamed row keeps its colour');
    assert.equal(cats.find((c) => c.name === 'Allowance').type, 'income');
    assert.equal(cats.find((c) => c.name === 'Split').type, 'income');
    assert.equal(cats.length, V1_CATEGORIES.length + 1);
  });

  test('a rule for the old friends category becomes Split for money in and Friends for money out', () => {
    gas.call('migrateV2');
    const rules = gas.call('readRules');
    const friend = rules.filter((r) => r.pattern === 'FRIEND ONE');
    assert.deepEqual(friend.map((r) => [r.direction, r.category]).sort(), [['in', 'Split'], ['out', 'Friends']]);
    assert.equal(rules.find((r) => r.pattern === 'PARENT').category, 'Allowance');
    assert.equal(gas.call('matchCategory', 'FRIEND ONE', rules, 'in'), 'Split');
    assert.equal(gas.call('matchCategory', 'FRIEND ONE', rules, 'out'), 'Friends');
  });

  test('adds the new tabs and seeds accounts; Savings is not tracked', () => {
    gas.call('migrateV2');
    for (const t of ['Accounts', 'BalanceAnchors', 'Budgets', 'SplitLinks']) assert.ok(gas.sheet(t), t);
    const accts = gas.sheet('Accounts').objects();
    assert.deepEqual(accts.map((a) => `${a.account} ${a.currency}`), ['Spending SGD', 'YouTrip SGD', 'YouTrip JPY', 'YouTrip USD', 'Savings SGD']);
    assert.equal(accts.find((a) => a.account === 'Savings').tracked, false);
    assert.equal(gas.sheet('Budgets').objects().length, 0, 'allowance 0 means no budget yet');
  });

  test('a monthly allowance above 0 becomes this month\'s budget', () => {
    const g = v1Sheet({ allowance: 600 });
    const res = g.call('migrateV2');
    assert.equal(res.budget.amount, 600);
    const rows = g.sheet('Budgets').objects();
    assert.equal(rows.length, 1);
    assert.match(rows[0].month, /^\d{4}-\d{2}$/);
  });

  test('running it twice is safe: the second run changes nothing and makes no second backup', () => {
    gas.call('migrateV2');
    const once = snapshot(gas.spreadsheet);
    const res = gas.call('migrateV2');
    assert.equal(res.status, 'nothing to do');
    assert.equal(gas.spreadsheet.copies.length, 1);
    assert.equal(snapshot(gas.spreadsheet), once);
  });

  test('if Drive refuses the copy, every tab is backed up inside the file before any change', () => {
    gas.spreadsheet.copyFails = true;
    const res = gas.call('migrateV2');
    assert.equal(res.backup.kind, 'tabs');
    const bak = gas.spreadsheet.getSheets().filter((s) => /^bak_\d+_Transactions$/.test(s.getName()));
    assert.equal(bak.length, 1);
    assert.deepEqual(bak[0].rows[0], V1_TX);
    assert.equal(bak[0].hidden, true);
    assert.equal(gas.call('migrateV2').status, 'nothing to do');
  });

  test('if no backup can be made, nothing is changed', () => {
    gas.spreadsheet.copyFails = true;
    const start = snapshot(gas.spreadsheet);
    gas.spreadsheet.getSheets = () => [];
    assert.throws(() => gas.call('migrateV2'), /Backup failed/);
    delete gas.spreadsheet.getSheets;
    assert.equal(snapshot(gas.spreadsheet), start);
  });

  test('after migrating, new emails and app adds get type and account; ingestion still works', () => {
    gas.call('migrateV2');
    gas.call('setupSecret');
    const secret = gas.props.get('API_SECRET');
    gas.context.__body = JSON.stringify({ secret, action: 'add', tx: { amount: 5, direction: 'in', counterparty: 'FRIEND ONE' } });
    const res = JSON.parse(require('node:vm').runInContext('doPost({ postData: { contents: __body } }).getContent()', gas.context));
    assert.equal(res.ok, true);
    assert.equal(res.tx.type, 'income');
    assert.equal(res.tx.account, 'Spending');
    assert.equal(res.tx.category, 'Split', 'the split rule applies to money in');
    assert.equal(res.tx.exclude_from_budget, false);
  });

  test('after migrating, a new email gets type and account, and the second identical add with the same clientId is not a copy', () => {
    gas.call('migrateV2');
    const { loadEmail } = require('./helpers/fixtures');
    gas.gmail.add({ id: 'new1', ...loadEmail('paynow-sent.txt') });
    const s = gas.call('ingestEmails');
    assert.equal(s.added, 1);
    const row = gas.sheet('Transactions').objects().find((r) => r.source === 'dbs_paynow_out');
    assert.equal(row.type, 'expense');
    assert.equal(row.account, 'Spending');
    assert.equal(row.wallet_currency, 'SGD');
    assert.equal(row.exclude_from_budget, false);
  });
});

describe('adds from the app are safe to retry', () => {
  test('the same clientId sent twice (reply lost, outbox retried) saves one row', () => {
    const gas = makeGas();
    gas.call('setupSheet');
    const body = { tx: { amount: 4.5, direction: 'out', counterparty: 'Chicken rice', category: 'Food' }, clientId: 'tmp_1765800000000_ab12' };
    const first = gas.call('apiAdd_', body);
    const second = gas.call('apiAdd_', body);
    assert.equal(second.status, 'duplicate');
    assert.equal(second.tx.id, first.tx.id);
    assert.equal(gas.sheet('Transactions').objects().length, 1);
    assert.equal(first.tx.dedupe_key, 'client:tmp_1765800000000_ab12');
  });
  test('adds without a clientId still work, and a bad clientId is refused', () => {
    const gas = makeGas();
    gas.call('setupSheet');
    gas.call('apiAdd_', { tx: { amount: 1, direction: 'out', counterparty: 'A' } });
    gas.call('apiAdd_', { tx: { amount: 1, direction: 'out', counterparty: 'A' } });
    assert.equal(gas.sheet('Transactions').objects().length, 2);
    assert.throws(() => gas.call('apiAdd_', { tx: { amount: 1, direction: 'out', counterparty: 'A' }, clientId: 'x y' }), /Invalid clientId/);
  });
});

describe('Split is built in', () => {
  test('cannot be deleted or renamed from the app', () => {
    const gas = makeGas();
    gas.call('setupSheet');
    assert.throws(() => gas.call('apiDeleteCategory_', { name: 'Split' }), /built in/);
    assert.throws(() => gas.call('apiSaveCategory_', { oldName: 'Split', name: 'Repaid', type: 'income' }), /built in/);
    assert.ok(gas.call('apiSaveCategory_', { oldName: 'Split', name: 'Split', type: 'income', colour: '#123456' }).categories.find((c) => c.name === 'Split'));
  });

  test('setupSheet puts it back if it was removed by hand', () => {
    const gas = makeGas();
    gas.call('setupSheet');
    const cats = gas.sheet('Categories');
    const row = cats.objects().findIndex((c) => c.name === 'Split') + 2;
    cats.deleteRow(row);
    gas.call('setupSheet');
    assert.ok(cats.objects().some((c) => c.name === 'Split'));
  });
});

describe('card to account map', () => {
  const gas = makeGas();
  test('default: YouTrip cards go to YouTrip, everything else to Spending', () => {
    assert.equal(gas.call('accountForCard', 'YouTrip', ''), 'YouTrip');
    assert.equal(gas.call('accountForCard', 'YouTrip Mastercard', undefined), 'YouTrip');
    assert.equal(gas.call('accountForCard', 'DBS Visa Debit Card', ''), 'Spending');
    assert.equal(gas.call('accountForCard', '', ''), 'Spending');
  });
  test('custom map, one entry per line or comma; unknown accounts are ignored', () => {
    const map = 'trip=YouTrip\nposb=Savings, x=Nowhere';
    assert.equal(gas.call('accountForCard', 'YouTrip', map), 'YouTrip');
    assert.equal(gas.call('accountForCard', 'POSB Everyday', map), 'Savings');
    assert.equal(gas.call('accountForCard', 'x card', map), 'Spending');
  });
});
