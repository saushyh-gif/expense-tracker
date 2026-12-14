const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { makeGas } = require('./helpers/gas');
const { loadEmail } = require('./helpers/fixtures');

const SECRET = 'a'.repeat(40);
let gas;

function post(body, raw) {
  const contents = raw !== undefined ? raw : JSON.stringify(body);
  const out = gas.call('doPost', { postData: { contents, type: 'text/plain' }, parameter: {} });
  return JSON.parse(out.content);
}
const api = (action, extra = {}) => post({ secret: SECRET, action, ...extra });
const rows = () => gas.sheet('Transactions').objects();

beforeEach(() => {
  gas = makeGas({ properties: { API_SECRET: SECRET } });
  gas.call('setupSheet');
});

describe('auth', () => {
  test('no secret, wrong secret, wrong length and non-JSON are all rejected without data', () => {
    for (const body of [{ action: 'bootstrap' }, { secret: 'b'.repeat(40), action: 'bootstrap' }, { secret: SECRET + 'x', action: 'bootstrap' }, { secret: SECRET.slice(1), action: 'bootstrap' }, { secret: 123, action: 'bootstrap' }]) {
      assert.deepEqual(post(body), { ok: false, error: 'unauthorised' });
    }
    assert.deepEqual(post(null, 'not json'), { ok: false, error: 'unauthorised' });
  });

  test('server with no secret configured rejects everything', () => {
    gas.props.delete('API_SECRET');
    assert.deepEqual(api('ping'), { ok: false, error: 'unauthorised' });
  });

  test('doGet is a health check that returns no data', () => {
    const out = JSON.parse(gas.call('doGet', {}).content);
    assert.deepEqual(Object.keys(out).sort(), ['message', 'ok', 'service']);
  });

  test('unknown action', () => assert.deepEqual(api('dropTables'), { ok: false, error: 'unknown_action' }));
});

describe('transactions', () => {
  test('add -> bootstrap -> update -> delete -> undelete', () => {
    const added = api('add', { tx: { amount: 4.5, direction: 'out', counterparty: 'Chicken Rice', category: 'Food', datetime: '2026-12-13T12:30', notes: 'lunch' } });
    assert.equal(added.ok, true);
    const id = added.tx.id;
    assert.equal(added.tx.source, 'manual');
    assert.equal(added.tx.user_edited, true);
    assert.equal(added.tx.amount_sgd, 4.5);
    assert.equal(added.tx.datetime, '2026-12-13T12:30:00+08:00');

    const boot = api('bootstrap');
    assert.equal(boot.transactions.length, 1);
    assert.equal(boot.categories.length, 12);
    assert.equal(boot.config.allowance_reset_day, 1);

    const upd = api('update', { id, patch: { amount: 5, category: 'Groceries', counterparty: 'ignored? no, editable' } });
    assert.equal(upd.tx.amount, 5);
    assert.equal(upd.tx.amount_sgd, 5);
    assert.equal(upd.tx.category, 'Groceries');

    api('delete', { id });
    assert.equal(api('bootstrap').transactions.length, 0);
    assert.equal(rows()[0].deleted, true, 'soft delete keeps the row');
    api('undelete', { id });
    assert.equal(api('bootstrap').transactions.length, 1);
  });

  test('bootstrap lists newest first', () => {
    api('add', { tx: { amount: 1, direction: 'out', counterparty: 'A', datetime: '2026-12-01T10:00:00+08:00' } });
    api('add', { tx: { amount: 2, direction: 'out', counterparty: 'B', datetime: '2026-12-05T10:00:00+08:00' } });
    assert.deepEqual(api('bootstrap').transactions.map((t) => t.counterparty), ['B', 'A']);
  });

  test('validation errors are friendly', () => {
    assert.match(api('add', { tx: { amount: 0, direction: 'out' } }).error, /Amount/);
    assert.match(api('add', { tx: { amount: 3, direction: 'sideways' } }).error, /Direction/);
    assert.match(api('add', { tx: { amount: 3, direction: 'out', category: 'Nope' } }).error, /Unknown category/);
    assert.match(api('update', { id: 'tx_missing', patch: {} }).error, /Not found/);
  });

  test('update cannot touch internal fields', () => {
    const { tx } = api('add', { tx: { amount: 3, direction: 'out', counterparty: 'X' } });
    api('update', { id: tx.id, patch: { source: 'dbs_nets', dedupe_key: 'hack', id: 'other', amount: 3 } });
    const r = rows()[0];
    assert.equal(r.source, 'manual');
    assert.equal(r.id, tx.id);
    assert.equal(r.dedupe_key, `manual:${tx.id}`);
  });

  test('"always use this category" creates a rule and categorises matching inbox items', () => {
    gas.gmail.add({ id: 'm1', ...loadEmail('nets.txt') });
    gas.call('ingestEmails');
    api('add', { tx: { amount: 2, direction: 'out', counterparty: 'Merchant Name Pte Ltd' } });
    const inbox = api('bootstrap').transactions.filter((t) => !t.category);
    assert.equal(inbox.length, 2);
    const res = api('update', { id: inbox[0].id, patch: { category: 'Food' }, rememberCategory: true });
    assert.equal(res.rule.pattern, 'MERCHANT NAME');
    assert.equal(res.rule.applied, 1, 'the other uncategorised MERCHANT NAME row');
    assert.equal(api('bootstrap').transactions.filter((t) => !t.category).length, 0);
    assert.deepEqual(api('bootstrap').rules, [{ pattern: 'MERCHANT NAME', category: 'Food' }]);
  });
});

describe('duplicates', () => {
  function makePair() {
    const manual = api('add', { tx: { amount: 12.9, direction: 'out', counterparty: 'A&W', category: 'Food', datetime: '2026-12-12T13:04:00+08:00' } }).tx;
    const wallet = post({ secret: SECRET, merchant: 'A&W Restaurant', amount: 'S$12.90', card: 'DBS Visa Debit', datetime: '2026-12-12T13:06:00+08:00' });
    return { manual, wallet };
  }

  test('Apple Pay capture of a purchase you already typed is flagged, not deleted', () => {
    const { manual, wallet } = makePair();
    assert.equal(wallet.status, 'added');
    assert.equal(wallet.possibleDuplicateOf, manual.id);
    assert.equal(api('bootstrap').transactions.length, 2);
  });

  test('keep both clears the flag', () => {
    const { wallet } = makePair();
    api('resolveDuplicate', { id: wallet.tx.id, keep: 'both' });
    assert.equal(rows().filter((r) => r.dup_of).length, 0);
    assert.equal(api('bootstrap').transactions.length, 2);
  });

  test('merge keeps the original and carries nothing it already has', () => {
    const { manual, wallet } = makePair();
    const res = api('resolveDuplicate', { id: wallet.tx.id, keep: 'other' });
    assert.equal(res.kept[0].id, manual.id);
    const live = api('bootstrap').transactions;
    assert.deepEqual(live.map((t) => t.id), [manual.id]);
  });

  test('keeping the flagged row copies the category from the one deleted', () => {
    const { manual, wallet } = makePair();
    api('resolveDuplicate', { id: wallet.tx.id, keep: 'this' });
    const live = api('bootstrap').transactions;
    assert.equal(live.length, 1);
    assert.equal(live[0].id, wallet.tx.id);
    assert.equal(live[0].category, 'Food');
    assert.equal(live[0].dup_of, '');
    assert.notEqual(live[0].id, manual.id);
  });
});

describe('categories, rules and settings', () => {
  test('add a category with a budget', () => {
    const res = api('saveCategory', { name: 'Gym', type: 'expense', colour: '#112233', budget: 40 });
    assert.ok(res.categories.find((c) => c.name === 'Gym' && c.budget === 40));
    assert.ok(gas.sheet('Summary').getDataRange().getValues().some((r) => r[0] === 'Gym'));
  });

  test('rename a category updates transactions and rules', () => {
    api('add', { tx: { amount: 3, direction: 'out', counterparty: 'Kopi', category: 'Food' } });
    api('saveRule', { pattern: 'kopi', category: 'Food' });
    const res = api('saveCategory', { oldName: 'Food', name: 'Food and drinks', type: 'expense', colour: '#F97316' });
    assert.equal(res.renamed, 1);
    assert.equal(rows()[0].category, 'Food and drinks');
    assert.equal(api('bootstrap').rules[0].category, 'Food and drinks');
  });

  test('delete a category moves its transactions and removes its rules', () => {
    api('add', { tx: { amount: 3, direction: 'out', counterparty: 'Movie', category: 'Entertainment' } });
    api('saveRule', { pattern: 'movie', category: 'Entertainment' });
    const res = api('deleteCategory', { name: 'Entertainment', reassignTo: 'Other' });
    assert.equal(res.moved, 1);
    assert.equal(rows()[0].category, 'Other');
    assert.equal(res.rules.length, 0);
    assert.ok(!res.categories.find((c) => c.name === 'Entertainment'));
  });

  test('rules: save, update in place, delete', () => {
    api('saveRule', { pattern: 'grab', category: 'Transport' });
    api('saveRule', { pattern: 'GRAB', category: 'Food' });
    assert.deepEqual(api('bootstrap').rules, [{ pattern: 'GRAB', category: 'Food' }]);
    api('deleteRule', { pattern: 'GRAB' });
    assert.deepEqual(api('bootstrap').rules, []);
  });

  test('settings: allowance and reset day, with limits', () => {
    assert.equal(api('setConfig', { key: 'monthly_allowance', value: 600 }).ok, true);
    assert.equal(api('bootstrap').config.monthly_allowance, 600);
    assert.match(api('setConfig', { key: 'allowance_reset_day', value: 31 }).error, /1 to 28/);
    assert.match(api('setConfig', { key: 'first_run_done', value: 1 }).error, /cannot be changed/);
  });
});

describe('Apple Pay endpoint', () => {
  test('accepts the documented body without an action', () => {
    const res = post({ secret: SECRET, merchant: 'Toast Box', amount: 'S$5.20', currency: '', card: 'DBS Visa Debit 1234', datetime: '2026-12-13T08:15:00+08:00' });
    assert.equal(res.status, 'added');
    assert.equal(res.tx.source, 'apple_pay');
    assert.equal(res.tx.amount, 5.2);
    assert.equal(res.tx.currency, 'SGD');
    assert.equal(res.tx.account_last4, '1234');
    assert.equal(res.tx.notes, 'Card: DBS Visa Debit 1234');
  });

  test('the same Shortcut firing twice adds one row', () => {
    const body = { secret: SECRET, merchant: 'Toast Box', amount: 5.2, card: 'DBS', datetime: '2026-12-13T08:15:00+08:00' };
    assert.equal(post(body).status, 'added');
    assert.equal(post(body).status, 'duplicate');
    assert.equal(rows().length, 1);
  });

  test('YouTrip yen spend keeps original currency; SGD filled from FX tab', () => {
    const fx = gas.sheet('FX');
    const jpyRow = fx.objects().findIndex((r) => r.currency === 'JPY') + 2;
    fx.getRange(jpyRow, 2).setValue(0.0089);
    const res = post({ secret: SECRET, merchant: 'LAWSON', amount: '¥1,200', card: 'YouTrip', datetime: '2026-12-13T09:00:00+08:00' });
    assert.equal(res.tx.currency, 'JPY');
    assert.equal(res.tx.amount, 1200);
    assert.equal(res.tx.amount_sgd, 10.68);
  });

  test('explicit amount_sgd from the Shortcut wins', () => {
    const res = post({ secret: SECRET, merchant: 'Olive Young', amount: '₩15,000', card: 'YouTrip', amount_sgd: 14.8 });
    assert.equal(res.tx.currency, 'KRW');
    assert.equal(res.tx.amount_sgd, 14.8);
  });

  test('unreadable amount is a clear error', () => {
    assert.match(post({ secret: SECRET, merchant: 'X', amount: 'free' }).error, /Could not read the amount/);
  });
});

describe('parseWalletAmount', () => {
  const cases = [
    ['S$4.50', '', 4.5, 'SGD'], ['$4.50', '', 4.5, 'SGD'], ['$4.50', 'usd', 4.5, 'USD'], ['US$12.00', '', 12, 'USD'],
    ['¥1,200', '', 1200, 'JPY'], ['JP¥1,200', '', 1200, 'JPY'], ['CN¥30.50', '', 30.5, 'CNY'], ['₩5,000', '', 5000, 'KRW'],
    ['€3,50', '', 3.5, 'EUR'], ['€1.234,56', '', 1234.56, 'EUR'], ['£2.00', '', 2, 'GBP'], ['RM12.90', '', 12.9, 'MYR'],
    ['฿100.00', '', 100, 'THB'], ['SGD 1,234.56', '', 1234.56, 'SGD'], ['MYR 8.00', '', 8, 'MYR'], ['NT$150', '', 150, 'TWD'],
    [7.25, '', 7.25, 'SGD'], ['12', 'JPY', 12, 'JPY'],
  ];
  for (const [raw, hint, amount, currency] of cases) {
    test(`${raw} (${hint || 'no hint'}) -> ${amount} ${currency}`, () => {
      assert.deepEqual(gas.call('parseWalletAmount', raw, hint), { amount, currency });
    });
  }
});

test('every Apps Script file loads on its own (no load-order dependencies)', () => {
  const dir = path.join(__dirname, '..', 'apps-script');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js'))) {
    const ctx = vm.createContext({ console });
    assert.doesNotThrow(() => vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), ctx), f);
  }
});

describe('request log', () => {
  function captureLogs(t) {
    const lines = [];
    t.mock.method(console, 'log', (...args) => { lines.push(args.join(' ')); });
    return lines;
  }

  test('a wallet call logs its action and outcome, never the secret or the body', (t) => {
    const lines = captureLogs(t);
    post({ secret: SECRET, merchant: 'Kopi Corner', amount: 'S$4.50', card: 'DBS Visa Debit 1234' });
    const line = lines.find((l) => l.startsWith('api '));
    assert.ok(line, 'no api log line');
    const entry = JSON.parse(line.slice(4));
    assert.equal(entry.action, 'wallet');
    assert.equal(entry.format, 'json');
    assert.equal(entry.ok, true);
    assert.equal(entry.status, 'added');
    const all = lines.join('\n');
    for (const leak of [SECRET, 'Kopi', '4.50', '1234']) assert.ok(!all.includes(leak), 'log contains ' + leak);
  });

  test('a rejected call logs the error without the secret it was sent', (t) => {
    const lines = captureLogs(t);
    const wrong = 'b'.repeat(40);
    post({ secret: wrong, action: 'bootstrap' });
    const entry = JSON.parse(lines.find((l) => l.startsWith('api ')).slice(4));
    assert.deepEqual([entry.action, entry.ok, entry.error], ['bootstrap', false, 'unauthorised']);
    assert.ok(!lines.join('\n').includes(wrong));
  });

  test('a Shortcuts form body works like JSON and is logged as form', (t) => {
    const lines = captureLogs(t);
    const out = JSON.parse(gas.call('doPost', {
      postData: { contents: 'secret=x&merchant=Form+Test', type: 'application/x-www-form-urlencoded' },
      parameter: { secret: SECRET, merchant: 'Form Test', amount: 'S$0.01' },
    }).content);
    assert.equal(out.status, 'added');
    assert.equal(rows().at(-1).counterparty, 'Form Test');
    assert.equal(JSON.parse(lines.find((l) => l.startsWith('api ')).slice(4)).format, 'form');
  });
});
