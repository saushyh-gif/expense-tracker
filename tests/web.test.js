// Tests for the pure web modules (stats, csv, format) and the service worker file list.
const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const WEB = path.join(__dirname, '..', 'web');
const load = (p) => import(pathToFileURL(path.join(WEB, p)).href);
let stats, csv, format;
before(async () => {
  stats = await load('js/stats.js');
  csv = await load('js/csv.js');
  format = await load('js/format.js');
});

const at = (iso) => Date.parse(iso);
const tx = (datetime, amount, extra = {}) => ({
  id: `t${Math.random()}`, datetime, amount, currency: 'SGD', amount_sgd: amount, direction: 'out', counterparty: 'X',
  category: 'Food', source: 'manual', notes: '', deleted: false, dup_of: '', ...extra,
});

describe('allowance period (Singapore time)', () => {
  test('calendar month', () => {
    const p = stats.periodFor(at('2026-12-13T10:00:00+08:00'), 1);
    assert.equal(p.start, '2026-12-01');
    assert.equal(p.end, '2027-01-01');
    assert.equal(p.daysTotal, 31);
    assert.equal(p.daysElapsed, 13);
    assert.equal(p.daysLeft, 19);
    assert.equal(p.label, 'December 2026');
  });

  test('uses SGT: 00:30 on 1 Jan in Singapore is already January (still Dec 31 in UTC)', () => {
    const p = stats.periodFor(at('2027-01-01T00:30:00+08:00'), 1);
    assert.equal(p.start, '2027-01-01');
  });

  test('reset day 25: before the 25th belongs to the period that started last month', () => {
    const p = stats.periodFor(at('2026-12-10T12:00:00+08:00'), 25);
    assert.equal(p.start, '2026-11-25');
    assert.equal(p.end, '2026-12-25');
    const q = stats.periodFor(at('2026-12-25T00:01:00+08:00'), 25);
    assert.equal(q.start, '2026-12-25');
    assert.equal(q.end, '2027-01-25');
  });

  test('previous period lines up to the same day for comparison', () => {
    const p = stats.periodFor(at('2026-12-13T10:00:00+08:00'), 1);
    const prev = stats.previousPeriod(p);
    assert.equal(prev.start, '2026-11-01');
    assert.equal(prev.end, '2026-12-01');
    assert.equal(prev.today, '2026-11-13');
  });

  test('January period from a reset day wraps the year', () => {
    const p = stats.periodFor(at('2027-01-05T12:00:00+08:00'), 15);
    assert.equal(p.start, '2026-12-15');
    assert.equal(p.end, '2027-01-15');
  });
});

describe('summaries', () => {
  const now = at('2026-12-13T10:00:00+08:00');
  const txs = [
    tx('2026-12-01T00:10:00+08:00', 10),
    tx('2026-12-12T12:00:00+08:00', 5, { category: 'Transport' }),
    tx('2026-12-12T12:00:00+08:00', 300, { direction: 'in', category: 'Allowance and transfers' }),
    tx('2026-12-12T12:01:00+08:00', 5, { category: '', dup_of: 'x' }), // waiting for duplicate decision
    tx('2026-12-12T12:02:00+08:00', 99, { deleted: true }),
    tx('2026-12-12T13:00:00+08:00', 1200, { currency: 'JPY', amount_sgd: '' }), // no FX rate yet
    tx('2026-11-30T23:59:00+08:00', 20),
    tx('2026-11-05T12:00:00+08:00', 12),
    tx('2026-11-20T12:00:00+08:00', 40),
  ];
  const categories = [
    { name: 'Food', type: 'expense', colour: '#F97316', budget: 12 },
    { name: 'Transport', type: 'expense', colour: '#3B82F6', budget: '' },
    { name: 'Groceries', type: 'expense', colour: '#22C55E', budget: 100 },
  ];

  test('totals skip deleted, flagged duplicates and spends waiting for FX', () => {
    const s = stats.summarize(txs, '2026-12-01', '2027-01-01');
    assert.equal(s.spent, 15);
    assert.equal(s.income, 300);
    assert.equal(s.net, 285);
    assert.equal(s.pendingFx, 1);
    assert.deepEqual(s.byCategory, { Food: 10, Transport: 5 });
  });

  test('home model: allowance left, per day, change vs same point last month, budgets', () => {
    const m = stats.homeModel(txs, categories, { monthly_allowance: 600, allowance_reset_day: 1 }, now);
    assert.equal(m.left, 585);
    assert.equal(m.perDay, Math.round((585 / 19) * 100) / 100);
    assert.equal(m.lastToDate.spent, 12, 'only 1 to 13 Nov');
    assert.equal(m.lastFull.spent, 72);
    assert.equal(m.change, 25);
    const food = m.categories.find((c) => c.key === 'Food');
    assert.equal(food.status, 'warn', '10 of 12 is over 80%');
    const groceries = m.categories.find((c) => c.key === 'Groceries');
    assert.equal(groceries.spent, 0, 'budgeted categories show even with no spending');
    assert.equal(m.categories.find((c) => c.key === 'Transport').status, 'none');
  });

  test('budget status thresholds', () => {
    assert.equal(stats.budgetStatus(79, 100), 'ok');
    assert.equal(stats.budgetStatus(80, 100), 'warn');
    assert.equal(stats.budgetStatus(100, 100), 'warn');
    assert.equal(stats.budgetStatus(100.01, 100), 'over');
    assert.equal(stats.budgetStatus(5, ''), 'none');
  });
});

describe('filters and lists', () => {
  const txs = [
    tx('2026-12-12T12:00:00+08:00', 4.5, { counterparty: 'Kopi Corner' }),
    tx('2026-12-11T12:00:00+08:00', 120, { direction: 'in', category: '', counterparty: 'Mum', source: 'dbs_paynow_in' }),
    tx('2026-11-11T12:00:00+08:00', 9, { counterparty: 'Kopi Corner', category: 'Food', notes: 'with friends' }),
    tx('2026-11-10T12:00:00+08:00', 9, { deleted: true }),
  ];
  test('search, month, category, uncategorised, source, direction', () => {
    assert.equal(stats.filterTx(txs, { q: 'kopi' }).length, 2);
    assert.equal(stats.filterTx(txs, { q: 'friends' }).length, 1);
    assert.equal(stats.filterTx(txs, { month: '2026-12' }).length, 2);
    assert.equal(stats.filterTx(txs, { category: '__none__' }).length, 1);
    assert.equal(stats.filterTx(txs, { source: 'dbs_paynow_in' }).length, 1);
    assert.equal(stats.filterTx(txs, { direction: 'out' }).length, 2);
    assert.equal(stats.filterTx(txs, {}).length, 3, 'deleted are hidden');
  });
  test('months present, newest first', () => assert.deepEqual(stats.monthsPresent(txs), ['2026-12', '2026-11']));
  test('payee suggestions remember the last category', () => {
    const s = stats.payeeSuggestions(txs);
    assert.equal(s[0].name, 'Kopi Corner');
    assert.equal(s[0].count, 2);
    assert.equal(s[0].category, 'Food');
  });
  test('inbox lists', () => {
    const list = [tx('2026-12-12T12:00:00+08:00', 1, { category: '' }), tx('2026-12-12T12:00:00+08:00', 1, { category: '', dup_of: 'a' })];
    assert.equal(stats.needsCategory(list).length, 1);
    assert.equal(stats.pendingDuplicates(list).length, 1);
  });
});

describe('csv', () => {
  test('quotes commas and blocks formula injection', () => {
    const out = csv.toCsv([tx('2026-12-12T12:05:00+08:00', 4.5, { counterparty: '=HYPERLINK("x")', notes: 'a, b', category: 'Food' })]);
    const [head, row] = out.trim().split('\r\n');
    assert.equal(head, 'date,time,direction,amount,currency,amount_sgd,counterparty,category,source,notes,id');
    assert.match(row, /^2026-12-12,12:05,out,4\.50,SGD,4\.50,"'=HYPERLINK\(""x""\)",Food,manual,"a, b",/);
  });
});

describe('format', () => {
  test('money', () => {
    assert.equal(format.money(1234.5), 'S$1,234.50');
    assert.equal(format.money(-3), '-S$3.00');
    assert.equal(format.money(1200, 'JPY'), 'JPY 1,200');
    assert.equal(format.txMoney({ direction: 'in', amount: 120, currency: 'SGD' }), '+S$120.00');
  });
  test('datetime-local round trip is SGT', () => {
    assert.equal(format.localInputToIso('2026-12-13T14:05'), '2026-12-13T14:05:00+08:00');
    assert.equal(format.sgtLocalInputValue('2026-12-13T14:05:00+08:00'), '2026-12-13T14:05');
  });
});

test('service worker caches every web file it needs', () => {
  const sw = fs.readFileSync(path.join(WEB, 'sw.js'), 'utf8');
  const listed = new Set([...sw.matchAll(/'\.\/([^']+)'/g)].map((m) => m[1]));
  const walk = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  const jsFiles = walk(path.join(WEB, 'js')).map((f) => path.relative(WEB, f).split(path.sep).join('/'));
  for (const f of [...jsFiles, 'index.html', 'styles.css', 'manifest.webmanifest']) assert.ok(listed.has(f), `sw.js is missing ./${f}`);
});

test('web app uses only relative URLs (works under the GitHub Pages sub-path)', () => {
  const html = fs.readFileSync(path.join(WEB, 'index.html'), 'utf8');
  for (const m of html.matchAll(/(?:src|href)="([^"#]+)"/g)) assert.ok(m[1].startsWith('./'), m[1]);
  const manifest = JSON.parse(fs.readFileSync(path.join(WEB, 'manifest.webmanifest'), 'utf8'));
  assert.ok(manifest.start_url.startsWith('./'));
  for (const i of manifest.icons) assert.ok(fs.existsSync(path.join(WEB, i.src)), i.src);
});
