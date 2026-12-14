const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { makeGas } = require('./helpers/gas');
const { loadEmail, listFixtures } = require('./helpers/fixtures');

function freshEnv() {
  const gas = makeGas();
  gas.call('setupSheet');
  return gas;
}

function addFixture(gas, id, file, overrides = {}) {
  const email = { ...loadEmail(file), ...overrides };
  gas.gmail.add({ id, ...email, html: file.includes('html') });
}

const txRows = (gas) => gas.sheet('Transactions').objects();

function editCell(gas, rowNum, header, value) {
  const sheet = gas.sheet('Transactions');
  const headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0];
  const col = headers.indexOf(header) + 1;
  sheet.getRange(rowNum, col).setValue(value);
  gas.context.__e = { range: sheet.getRange(rowNum, col) };
  vm.runInContext('onEdit(__e)', gas.context);
}

describe('setupSheet', () => {
  test('creates every tab with headers and seeds categories and config', () => {
    const gas = freshEnv();
    const names = gas.spreadsheet.getSheets().map((s) => s.getName());
    assert.equal(names[0], 'Transactions');
    for (const n of ['Transactions', 'Categories', 'PayeeRules', 'Config', 'FX', 'ProcessedMessages', 'Summary']) assert.ok(names.includes(n), n);
    const cats = gas.sheet('Categories').objects();
    assert.equal(cats.length, 13);
    assert.deepEqual(cats.map((c) => c.name).slice(0, 3), ['Food', 'Grab', 'Transport']);
    const cfg = gas.call('readConfig');
    assert.equal(cfg.backfill_days, 60);
    assert.equal(cfg.allowance_reset_day, 1);
    assert.equal(gas.spreadsheet.getSpreadsheetTimeZone(), 'Asia/Singapore');
  });

  test('running it twice changes nothing and keeps data', () => {
    const gas = freshEnv();
    gas.sheet('Categories').getRange(2, 4).setValue(150);
    gas.call('setupSheet');
    assert.equal(gas.sheet('Categories').objects().length, 13);
    assert.equal(gas.sheet('Categories').objects()[0].budget, 150);
    assert.equal(gas.sheet('Config').objects().filter((r) => r.key === 'monthly_allowance').length, 1);
  });

  test('a new field added to TX_HEADERS is appended as a column on re-run', () => {
    const gas = freshEnv();
    vm.runInContext("TX_HEADERS.push('tags')", gas.context);
    gas.call('setupSheet');
    const headers = gas.sheet('Transactions').getRange(1, 1, 1, 30).getValues()[0].filter(Boolean);
    assert.equal(headers[headers.length - 1], 'tags');
  });

  test('Summary has a SUMIFS per category and month plus the overall budget rows', () => {
    const gas = freshEnv();
    const rows = gas.sheet('Summary').getDataRange().getValues();
    const food = rows.find((r) => r[0] === 'Food');
    assert.match(food[1], /^=SUMIFS\(Transactions!\$Q:\$Q,Transactions!\$G:\$G,\$A\d+,Transactions!\$E:\$E,"out"/);
    assert.equal(food.length, 13, 'no per-category budget column');
    assert.match(rows.find((r) => r[0] === 'Monthly budget')[1], /Budgets!/);
    assert.match(rows.find((r) => r[0] === 'Not in budget (one-offs)')[1], /TRUE/);
    assert.ok(rows.find((r) => r[0] === 'Budget left'));
    assert.ok(rows.find((r) => r[0] === 'Total income'));
  });

  test('Summary subtracts linked split repayments (your share, and only unlinked repayments as income)', () => {
    const gas = freshEnv();
    const rows = gas.sheet('Summary').getDataRange().getValues();
    const food = rows.find((r) => r[0] === 'Food')[1];
    assert.match(food, /-IFERROR\(SUMPRODUCT\(ARRAYFORMULA\(SplitLinks!\$D\$2:\$D\*/, 'minus linked amounts');
    assert.match(food, /VLOOKUP\(SplitLinks!\$B\$2:\$B,\{Transactions!\$A:\$A,Transactions!\$G:\$G\},2,FALSE\)/, 'by the expense category');
    const split = rows.filter((r) => r[0] === 'Split').pop()[1];
    assert.match(split, /VLOOKUP\(SplitLinks!\$C\$2:\$C,\{Transactions!\$A:\$A,Transactions!\$G:\$G\}/, 'income side by the repayment');
    assert.match(rows.find((r) => r[0] === 'Not in budget (one-offs)')[1], /exclude_from_budget|TRUE\)\)\),0\)$/);
  });

  test('the version 4 rebuild adds the Grab category once, and never twice', () => {
    const gas = freshEnv();
    const cats = () => gas.sheet('Categories').objects().filter((c) => c.name === 'Grab').length;
    assert.equal(cats(), 1, 'new Sheets get it from the seed');
    const t = gas.call('readTable', 'Categories');
    const row = gas.call('findRow', t, 'name', 'Grab');
    gas.sheet('Categories').deleteRow(row._row);
    gas.call('setConfigValue', 'summary_version', 3);
    assert.equal(gas.call('ensureSummaryCurrent_', gas.call('readConfig')), true);
    assert.equal(cats(), 1, 'added back by the upgrade');
    gas.sheet('Categories').deleteRow(gas.call('findRow', gas.call('readTable', 'Categories'), 'name', 'Grab')._row);
    gas.call('setConfigValue', 'summary_version', 4);
    gas.call('ensureSummaryCurrent_', gas.call('readConfig'));
    assert.equal(cats(), 0, 'deleting it later is respected');
  });
});

describe('ingestEmails', () => {
  let gas;
  beforeEach(() => {
    gas = freshEnv();
    listFixtures().forEach((f, i) => addFixture(gas, `m${i}`, f));
  });

  test('adds every valid alert and logs every message', () => {
    const summary = gas.call('ingestEmails');
    const valid = listFixtures().filter((f) => !loadEmail(f).body.includes('One-Time') && !['contact-details.txt', 'edocument.txt', 'paynow-sent-failed.txt', 'malformed-amount.txt', 'unknown-sender.txt', 'otp.txt'].includes(f));
    assert.equal(summary.added, valid.length);
    assert.equal(summary.errors, 0);
    assert.equal(txRows(gas).length, valid.length);
    assert.equal(gas.sheet('ProcessedMessages').objects().length, listFixtures().length);
    const nets = txRows(gas).find((r) => r.ref === '634400235594611');
    assert.equal(nets.amount, 0.3);
    assert.equal(nets.amount_sgd, 0.3);
    assert.equal(nets.direction, 'out');
    assert.equal(nets.category, '');
    assert.equal(nets.user_edited, false);
    assert.equal(nets.deleted, false);
    assert.equal(Object.prototype.toString.call(nets.datetime), '[object Date]');
    assert.equal(nets.datetime.toISOString(), '2026-12-09T18:54:00.000Z');
  });

  test('later runs still use a short window when Sheets turned last_ingest_at into a real date', () => {
    gas.call('ingestEmails');
    const cfg = gas.sheet('Config');
    const row = cfg.objects().findIndex((r) => r.key === 'last_ingest_at') + 2;
    cfg.getRange(row, 2).setValue(new Date());
    gas.call('ingestEmails');
    assert.match(gas.gmail.queries[1], /newer_than:2d$/);
    assert.match(gas.call('readConfig').last_ingest_at, /\+08:00$/);
  });

  test('first run uses backfill window and both sender addresses', () => {
    gas.call('ingestEmails');
    assert.equal(gas.gmail.queries[0], 'from:(ibanking.alert@dbs.com OR ibankingalert@dbs.com) newer_than:60d');
  });

  test('running again creates no duplicates and does not refetch processed messages', () => {
    gas.call('ingestEmails');
    const count = txRows(gas).length;
    const fetches = gas.gmail.getCalls;
    const second = gas.call('ingestEmails');
    assert.equal(second.added, 0);
    assert.equal(txRows(gas).length, count);
    assert.equal(gas.gmail.getCalls, fetches);
    assert.match(gas.gmail.queries[1], /newer_than:2d$/);
  });

  test('the same alert sent twice (new message id) is a duplicate, not a new row', () => {
    gas.call('ingestEmails');
    const count = txRows(gas).length;
    addFixture(gas, 'resend-1', 'nets.txt');
    addFixture(gas, 'resend-2', 'paynow-sent.txt');
    const s = gas.call('ingestEmails');
    assert.equal(s.duplicates, 2);
    assert.equal(txRows(gas).length, count);
  });

  test('payee rules categorise; unknown payees stay blank for the inbox', () => {
    gas.sheet('PayeeRules').appendRow(['merchant name', 'Food', '']);
    gas.call('ingestEmails');
    assert.equal(txRows(gas).find((r) => r.counterparty === 'MERCHANT NAME').category, 'Food');
    assert.equal(txRows(gas).find((r) => r.counterparty === 'PAYEE NAME').category, '');
  });

  test('a row you edited survives the next ingestion run', () => {
    gas.call('ingestEmails');
    const rowNum = txRows(gas).findIndex((r) => r.ref === '634400235594611') + 2;
    editCell(gas, rowNum, 'category', 'Transport');
    editCell(gas, rowNum, 'notes', 'bus top-up');
    assert.equal(txRows(gas)[rowNum - 2].user_edited, true);
    addFixture(gas, 'resend-3', 'nets.txt');
    gas.call('ingestEmails');
    const row = txRows(gas)[rowNum - 2];
    assert.equal(row.category, 'Transport');
    assert.equal(row.notes, 'bus top-up');
    assert.equal(row.amount, 0.3);
  });

  test('a message that fails to load is retried next run, not marked processed', () => {
    const real = gas.gmail.Users.Messages;
    let fail = true;
    Object.defineProperty(gas.gmail, 'Users', {
      get: () => ({
        Messages: {
          list: real.list,
          get: (u, id) => { if (fail && id === 'm0') throw new Error('Gmail timeout'); return real.get(u, id); },
        },
      }),
    });
    const s1 = gas.call('ingestEmails');
    assert.equal(s1.errors, 1);
    fail = false;
    const s2 = gas.call('ingestEmails');
    assert.equal(s2.errors, 0);
    assert.ok(gas.sheet('ProcessedMessages').objects().some((r) => r.message_id === 'm0'));
  });
});

describe('backlogs larger than one run (Milestone 0: real first run skipped 23 emails)', () => {
  const DAY = 86400000;
  function addPayNows(gas, prefix, count, daysAgo) {
    const base = loadEmail('paynow-sent.txt');
    for (let i = 0; i < count; i++) {
      const amount = (1 + i / 100 + daysAgo).toFixed(2);
      gas.gmail.add({ id: prefix + i, ...base, body: base.body.replace('SGD19.20', 'SGD' + amount), receivedAt: new Date(Date.now() - daysAgo * DAY - i * 60000).toISOString() });
    }
  }

  test('a first run with more than 60 emails finishes the backlog on the next run', () => {
    const gas = freshEnv();
    gas.gmail.honourNewerThan = true;
    addPayNows(gas, 'old', 65, 20);
    addPayNows(gas, 'new', 5, 0);
    const s1 = gas.call('ingestEmails');
    assert.equal(s1.added, 60);
    assert.equal(s1.remaining, 10);
    assert.notEqual(String(gas.call('readConfig').first_run_done).toLowerCase(), 'true');
    const s2 = gas.call('ingestEmails');
    assert.match(gas.gmail.queries[1], /newer_than:60d$/);
    assert.equal(s2.added, 10);
    assert.equal(s2.remaining, 0);
    assert.equal(gas.sheet('ProcessedMessages').objects().length, 70);
    assert.equal(String(gas.call('readConfig').first_run_done).toLowerCase(), 'true');
    gas.call('ingestEmails');
    assert.match(gas.gmail.queries[2], /newer_than:2d$/);
  });

  test('catchUpEmails imports emails a short window can no longer see, and is safe to rerun', () => {
    const gas = freshEnv();
    gas.gmail.honourNewerThan = true;
    addPayNows(gas, 'recent', 2, 0);
    gas.call('ingestEmails');
    addPayNows(gas, 'missed', 12, 20);
    assert.equal(gas.call('ingestEmails').added, 0);
    const c = gas.call('catchUpEmails');
    assert.equal(c.added, 12);
    assert.equal(c.remaining, 0);
    assert.match(gas.gmail.queries[gas.gmail.queries.length - 1], /newer_than:60d$/);
    assert.equal(txRows(gas).length, 14);
    assert.equal(gas.call('catchUpEmails').added, 0);
    assert.equal(txRows(gas).length, 14);
  });

  test('catchUpEmails retries emails once logged as unrecognised, without logging the still-unknown ones again', () => {
    const gas = freshEnv();
    addFixture(gas, 'fast1', 'fast-transfer-html.txt', { receivedAt: new Date(Date.now() - 5 * DAY).toISOString() });
    addFixture(gas, 'otp1', 'otp.txt', { receivedAt: new Date(Date.now() - 5 * DAY).toISOString() });
    gas.sheet('ProcessedMessages').appendRow(['fast1', '2026-11-23T05:18:00+08:00', 'ignored:unrecognised', '']);
    gas.sheet('ProcessedMessages').appendRow(['otp1', '2026-11-23T05:18:00+08:00', 'ignored:unrecognised', '']);
    assert.equal(gas.call('ingestEmails').added, 0);
    const c = gas.call('catchUpEmails');
    assert.equal(c.added, 1);
    assert.equal(txRows(gas)[0].source, 'dbs_fast_out');
    const logged = () => gas.sheet('ProcessedMessages').objects();
    assert.equal(logged().length, 3);
    assert.equal(gas.call('catchUpEmails').added, 0);
    assert.equal(logged().length, 3);
    assert.equal(txRows(gas).length, 1);
  });
});

describe('rows typed by hand in the Sheet', () => {
  test('onEdit gives a new row an id, defaults and SGD amount', () => {
    const gas = freshEnv();
    const sheet = gas.sheet('Transactions');
    sheet.getRange(2, 2, 1, 7).setValues([[new Date('2026-12-13T12:00:00+08:00'), -4.5, '', '', 'Chicken rice', 'Food', '']]);
    editCell(gas, 2, 'category', 'Food');
    const row = txRows(gas)[0];
    assert.match(row.id, /^tx_[0-9a-f]{12}$/);
    assert.equal(row.amount, 4.5);
    assert.equal(row.direction, 'out');
    assert.equal(row.currency, 'SGD');
    assert.equal(row.amount_sgd, 4.5);
    assert.equal(row.source, 'sheet');
    assert.equal(row.user_edited, true);
    assert.equal(row.deleted, false);
    assert.equal(row.dedupe_key, `manual:${row.id}`);
  });

  test('the 5-minute job also fixes rows onEdit missed (for example pasted from another app)', () => {
    const gas = freshEnv();
    gas.sheet('Transactions').getRange(2, 1, 1, 6).setValues([['', '2026-12-13 09:15', 12, 'sgd', 'in', 'Mum']]);
    gas.call('ingestEmails');
    const row = txRows(gas)[0];
    assert.ok(row.id);
    assert.equal(row.currency, 'SGD');
    assert.equal(row.direction, 'in');
    assert.equal(row.amount_sgd, 12);
    assert.equal(row.datetime.toISOString(), '2026-12-13T01:15:00.000Z');
  });

  test('editing the amount of an SGD row keeps amount_sgd in step', () => {
    const gas = freshEnv();
    addFixture(gas, 'a', 'nets.txt');
    gas.call('ingestEmails');
    editCell(gas, 2, 'amount', 0.5);
    assert.equal(txRows(gas)[0].amount_sgd, 0.5);
    assert.equal(txRows(gas)[0].user_edited, true);
  });
});

describe('foreign currency', () => {
  test('adds the currency to the FX tab, then fills amount_sgd once a rate exists', () => {
    const gas = freshEnv();
    gas.sheet('Transactions').getRange(2, 2, 1, 5).setValues([[new Date('2026-12-13T12:00:00+08:00'), 50, 'VND', 'out', 'Pho']]);
    gas.call('ingestEmails');
    const fx = gas.sheet('FX');
    const vndRow = fx.objects().findIndex((r) => r.currency === 'VND') + 2;
    assert.ok(vndRow >= 2);
    assert.match(fx.getRange(vndRow, 2).getValue(), /GOOGLEFINANCE\("CURRENCY:"&A\d+&"SGD"\)/);
    assert.equal(txRows(gas)[0].amount_sgd, '');
    fx.getRange(vndRow, 2).setValue(0.5);
    gas.call('ingestEmails');
    assert.equal(txRows(gas)[0].amount_sgd, 25);
  });
});

describe('triggers and secret', () => {
  test('installTriggers creates exactly one 5-minute trigger even if run twice', () => {
    const gas = freshEnv();
    gas.call('installTriggers');
    gas.call('installTriggers');
    assert.equal(gas.triggers.length, 1);
    assert.equal(gas.triggers[0].everyMinutes, 5);
    assert.equal(gas.triggers[0].handler, 'ingestEmails');
  });

  test('setupSecret creates a 40 character secret once', () => {
    const gas = freshEnv();
    assert.equal(gas.call('setupSecret'), 'created');
    const s = gas.props.get('API_SECRET');
    assert.match(s, /^[0-9a-f]{40}$/);
    assert.equal(gas.call('setupSecret'), 'exists');
    assert.equal(gas.props.get('API_SECRET'), s);
  });
});
