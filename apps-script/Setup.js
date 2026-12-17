/**
 * Setup.js
 * Run setupSheet() once from the Apps Script editor. It is safe to run again at any time:
 * it only creates what is missing, adds new columns at the end, and rebuilds the Summary tab
 * (which holds formulas only). It never deletes or clears your data.
 */

var SEED_CATEGORIES = [
  ['Food', 'expense', '#F97316'],
  ['Grab', 'expense', '#0f9d9a'],
  ['Transport', 'expense', '#3B82F6'],
  ['Groceries', 'expense', '#22C55E'],
  ['Shopping', 'expense', '#EC4899'],
  ['Entertainment', 'expense', '#A855F7'],
  ['Subscriptions', 'expense', '#6366F1'],
  ['Travel', 'expense', '#14B8A6'],
  ['Tuition income', 'income', '#16A34A'],
  ['Allowance', 'income', '#0EA5E9'],
  ['Friends', 'both', '#F59E0B'],
  ['Split', 'income', '#D97706'],
  ['Other', 'both', '#6B7280'],
];

// Categories the app relies on. setupSheet puts them back if they are missing, and the API
// will not rename or delete them. Split marks money friends pay you back for shared costs.
var SYSTEM_CATEGORIES = [['Split', 'income', '#D97706']];

// Accounts tab seed: one row per account and currency. Savings is only a transfer target.
var SEED_ACCOUNTS = [
  ['Spending', 'SGD', true, 1],
  ['YouTrip', 'SGD', true, 2],
  ['YouTrip', 'JPY', true, 3],
  ['YouTrip', 'USD', true, 4],
  ['Savings', 'SGD', false, 5],
];

var CONFIG_DEFAULTS = [
  ['monthly_allowance', 0, 'Your monthly allowance or budget in SGD. The app shows how much is left.'],
  ['allowance_reset_day', 1, 'Day of the month your allowance period starts (1 to 28).'],
  ['backfill_days', 60, 'On the first run, how many days of old DBS emails to import.'],
  ['dup_window_minutes', 10, 'Same amount captured twice within this many minutes is flagged as a possible duplicate.'],
  ['last_ingest_at', '', 'Set by the script. Last time emails were checked.'],
  ['first_run_done', '', 'Set by the script.'],
  ['card_account_map', 'YouTrip=YouTrip', 'Apple Pay card name words = account (Spending, YouTrip or Savings), one per line. Other cards go to Spending.'],
];

var SEED_FX = ['USD', 'JPY', 'KRW', 'MYR', 'THB', 'EUR', 'GBP', 'AUD', 'CNY', 'HKD', 'TWD', 'IDR'];

var SUMMARY_MONTHS = 12;
// Bump when buildSummary's formulas change; the 5-minute job then rebuilds the Summary tab once.
var SUMMARY_VERSION = 5;

function setupSheet() {
  var ss = spreadsheet_();
  ss.setSpreadsheetTimeZone('Asia/Singapore');
  try {
    ss.setSpreadsheetLocale('en_SG'); // day/month/year dates when you type in the Sheet
  } catch (e) {
    console.warn('Could not set locale: ' + e);
  }

  var tx = ensureTab_(TABS.tx, TX_HEADERS);
  var cats = ensureTab_(TABS.categories, CATEGORY_HEADERS);
  ensureTab_(TABS.rules, RULE_HEADERS);
  var config = ensureTab_(TABS.config, CONFIG_HEADERS);
  var fx = ensureTab_(TABS.fx, FX_HEADERS);
  ensureTab_(TABS.processed, PROCESSED_HEADERS);
  var accounts = ensureTab_(TABS.accounts, ACCOUNT_HEADERS);
  ensureTab_(TABS.anchors, ANCHOR_HEADERS);
  var budgets = ensureTab_(TABS.budgets, BUDGET_HEADERS);
  ensureTab_(TABS.splits, SPLIT_HEADERS);
  budgets.getRange('A2:A').setNumberFormat('@'); // keep "2026-12" as text, not a date

  if (cats.getLastRow() < 2) {
    cats.getRange(2, 1, SEED_CATEGORIES.length, 4).setValues(SEED_CATEGORIES.map(function (c) { return [c[0], c[1], c[2], '']; }));
  }
  ensureSystemCategories_();
  if (accounts.getLastRow() < 2) {
    accounts.getRange(2, 1, SEED_ACCOUNTS.length, 4).setValues(SEED_ACCOUNTS);
  }
  seedConfig_(config);
  if (fx.getLastRow() < 2) SEED_FX.forEach(ensureFxRow_);

  formatTransactions_(tx, cats);
  buildSummary();
  removeEmptyDefaultSheet_(ss);
  ss.setActiveSheet(tx);
  ss.moveActiveSheet(1);
  Logger.log('Setup complete. Next: run setupSecret() and installTriggers().');
  return 'ok';
}

/** Creates the tab if needed and makes sure every header exists (new ones are added at the end). */
function ensureTab_(name, headers) {
  var ss = spreadsheet_();
  var sheet = ss.getSheetByName(name) || ss.insertSheet(name);
  var lastCol = sheet.getLastColumn();
  var existing = lastCol > 0 ? sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); }) : [];
  var missing = headers.filter(function (h) { return existing.indexOf(h) === -1; });
  if (missing.length) {
    sheet.getRange(1, existing.length + 1, 1, missing.length).setValues([missing]);
  }
  sheet.setFrozenRows(1);
  sheet.getRange(1, 1, 1, existing.length + missing.length).setFontWeight('bold');
  return sheet;
}

function addCategoryIfMissing_(name, type, colour) {
  var table = readTable(TABS.categories);
  if (findRow(table, 'name', name)) return false;
  appendObject(table, { name: name, type: type, colour: colour, budget: '' });
  return true;
}

function ensureSystemCategories_() {
  var table = readTable(TABS.categories);
  SYSTEM_CATEGORIES.forEach(function (c) {
    if (!findRow(table, 'name', c[0])) appendObject(table, { name: c[0], type: c[1], colour: c[2], budget: '' });
  });
}

function seedConfig_(sheet) {
  var table = readTable(TABS.config);
  CONFIG_DEFAULTS.forEach(function (d) {
    if (!findRow(table, 'key', d[0])) appendObject(table, { key: d[0], value: d[1], description: d[2] });
  });
  sheet.autoResizeColumns(1, 3);
}

function headerMap_(sheet) {
  var headers = sheet.getRange(1, 1, 1, sheet.getLastColumn()).getValues()[0].map(function (h) { return String(h).trim(); });
  var map = {};
  headers.forEach(function (h, i) { if (h) map[h] = { index: i + 1, letter: colLetter_(i + 1) }; });
  map._count = headers.length;
  return map;
}

function colLetter_(n) {
  var s = '';
  while (n > 0) { var m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}

function formatTransactions_(tx, cats) {
  var h = headerMap_(tx);
  var rows = Math.max(tx.getMaxRows() - 1, 1);
  var col = function (name) { return tx.getRange(2, h[name].index, rows, 1); };

  col('datetime').setNumberFormat('yyyy-mm-dd hh:mm');
  col('created_at').setNumberFormat('yyyy-mm-dd hh:mm:ss');
  col('updated_at').setNumberFormat('yyyy-mm-dd hh:mm:ss');
  col('amount').setNumberFormat('#,##0.00');
  col('amount_sgd').setNumberFormat('#,##0.00');
  ['id', 'ref', 'dedupe_key', 'account_last4', 'dup_of'].forEach(function (name) { col(name).setNumberFormat('@'); });

  col('category').setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInRange(cats.getRange('A2:A'), true)
    .setAllowInvalid(false)
    .setHelpText('Pick a category from the Categories tab. Leave blank to put it in the Needs categorising inbox.')
    .build());
  col('direction').setDataValidation(SpreadsheetApp.newDataValidation()
    .requireValueInList(['out', 'in'], true)
    .setAllowInvalid(false)
    .build());
  if (h.type) {
    col('type').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(TX_TYPES, true).setAllowInvalid(false).build());
    ['account', 'to_account'].forEach(function (name) {
      col(name).setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(ACCOUNT_NAMES, true).setAllowInvalid(false).build());
    });
    col('exclude_from_budget').setDataValidation(SpreadsheetApp.newDataValidation().requireCheckbox().build());
    col('to_amount').setNumberFormat('#,##0.00');
    ['wallet_currency', 'to_currency'].forEach(function (name) { col(name).setNumberFormat('@'); });
  }
  if (h.rest_category) {
    col('rest_category').setDataValidation(SpreadsheetApp.newDataValidation()
      .requireValueInRange(cats.getRange('A2:A'), true)
      .setAllowInvalid(false)
      .setHelpText('Split repayments only: the income category for the part not linked to an expense, like Allowance.')
      .build());
  }

  var L = function (name) { return '$' + h[name].letter + '2'; };
  var all = tx.getRange(2, 1, rows, h._count);
  tx.setConditionalFormatRules([
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=' + L('deleted') + '=TRUE')
      .setFontColor('#9CA3AF').setStrikethrough(true).setRanges([all]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=AND(' + L('id') + '<>"",' + L('dup_of') + '<>"")')
      .setBackground('#FED7AA').setRanges([all]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=AND(' + L('id') + '<>"",' + L('category') + '="")')
      .setBackground('#FEF9C3').setRanges([all]).build(),
  ]);
  tx.hideColumns(h.dedupe_key.index);
}

/**
 * Rebuilds the Summary tab: categories as rows, the last 12 months as columns, then totals and
 * the one overall monthly budget (from the Budgets tab). Formulas only.
 */
function buildSummary() {
  var ss = spreadsheet_();
  var sheet = ss.getSheetByName(TABS.summary) || ss.insertSheet(TABS.summary);
  sheet.clear();
  sheet.setConditionalFormatRules([]);

  var t = headerMap_(tab_(TABS.tx));
  var T = function (name) { return "Transactions!$" + t[name].letter + ':$' + t[name].letter; };
  var categories = readCategories();
  var spendCats = categories.filter(function (x) { return x.type !== 'income'; }).map(function (x) { return x.name; });
  var incomeCats = categories.filter(function (x) { return x.type !== 'expense'; }).map(function (x) { return x.name; });

  var monthCols = [];
  for (var m = 0; m < SUMMARY_MONTHS; m++) monthCols.push(colLetter_(m + 2));
  var width = SUMMARY_MONTHS + 1;

  // Transfers between your own accounts are neither spending nor income.
  var notTransfer = t.type ? ',' + T('type') + ',"<>transfer"' : '';
  var sumifs = function (categoryCriterion, direction, col, extra) {
    return 'SUMIFS(' + T('amount_sgd') + ',' + T('category') + ',' + categoryCriterion + ',' + T('direction') + ',"' + direction + '",' +
      T('deleted') + ',FALSE,' + T('dup_of') + ',""' + notTransfer + (extra || '') + ',' + T('datetime') + ',">="&' + col + '$1,' + T('datetime') + ',"<"&EDATE(' + col + '$1,1))';
  };
  // A Split repayment whose rest is kept as income (rest_category, for example Allowance) counts
  // under that category instead of Split: what is linked is still subtracted there.
  var hasRest = !!t.rest_category;
  var incomeCell = function (categoryExpr, col, blankRow) {
    if (!hasRest) return '=' + sumifs(categoryExpr, 'in', col) + linked('repayment', categoryExpr, col);
    var own = sumifs(categoryExpr, 'in', col, ',' + T('rest_category') + ',""');
    var moved = blankRow ? '' : '+' + sumifs('"Split"', 'in', col, ',' + T('rest_category') + ',' + categoryExpr);
    return '=' + own + moved + linked('repayment', categoryExpr, col);
  };

  // Split repayments: an expense counts only your share (its amount minus what friends paid back,
  // in the expense's month) and a repayment counts as income only for its unlinked part. Worked
  // out from the SplitLinks tab, so nothing is stored. A link counts while both rows exist and are
  // not deleted, as in the app.
  var sl = ss.getSheetByName(TABS.splits) ? headerMap_(tab_(TABS.splits)) : {};
  var hasLinks = !!(sl.expense_id && sl.repayment_id && sl.amount_sgd && t.id);
  var L = function (name) { return 'SplitLinks!$' + sl[name].letter + '$2:$' + sl[name].letter; };
  var look = function (ids, name) { return 'VLOOKUP(' + ids + ',{' + T('id') + ',' + T(name) + '},2,FALSE)'; };
  var linked = function (side, categoryExpr, col, onlyExcluded) {
    if (!hasLinks) return '';
    var ids = L(side === 'expense' ? 'expense_id' : 'repayment_id');
    var parts = [
      L('amount_sgd'),
      '(IFERROR(TEXT(' + look(ids, 'datetime') + ',"yyyy-mm"),"")=TEXT(' + col + '$1,"yyyy-mm"))',
      '(IFERROR(' + look(L('expense_id'), 'deleted') + ',TRUE)=FALSE)',
      '(IFERROR(' + look(L('repayment_id'), 'deleted') + ',TRUE)=FALSE)',
    ];
    if (categoryExpr) {
      var cat = 'IFERROR(' + look(ids, 'category') + ',"#none")';
      if (side === 'repayment' && hasRest) {
        var rest = 'IFERROR(' + look(ids, 'rest_category') + ',"")';
        cat = 'IF(' + rest + '<>"",' + rest + ',' + cat + ')';
      }
      parts.push('(' + cat + '=' + categoryExpr + ')');
    }
    if (onlyExcluded) parts.push('(IFERROR(' + look(ids, 'exclude_from_budget') + ',FALSE)=TRUE)');
    return '-IFERROR(SUMPRODUCT(ARRAYFORMULA(' + parts.join('*') + ')),0)';
  };

  var rows = [];
  var header = ['Category'];
  monthCols.forEach(function (col, i) {
    header.push(i === 0 ? '=DATE(YEAR(TODAY()),MONTH(TODAY())-' + (SUMMARY_MONTHS - 1) + ',1)' : '=EDATE(' + monthCols[i - 1] + '1,1)');
  });
  rows.push(header);

  var section = function (label) { var r = [label]; for (var i = 1; i < width; i++) r.push(''); rows.push(r); };
  var catRow = function (name, direction) {
    var r = rows.length + 1;
    var line = [name];
    monthCols.forEach(function (col) { line.push(direction === 'in' ? incomeCell('$A' + r, col, false) : '=' + sumifs('$A' + r, direction, col) + linked('expense', '$A' + r, col)); });
    rows.push(line);
  };
  var blankCatRow = function (label, direction) {
    var line = [label];
    monthCols.forEach(function (col) { line.push(direction === 'in' ? incomeCell('""', col, true) : '=' + sumifs('""', direction, col) + linked('expense', '""', col)); });
    rows.push(line);
  };
  var totalRow = function (label, from, to) {
    var line = [label];
    monthCols.forEach(function (col) { line.push(to >= from ? '=SUM(' + col + from + ':' + col + to + ')' : 0); });
    rows.push(line);
    return rows.length;
  };

  section('SPENDING');
  var spendStart = rows.length + 1;
  spendCats.forEach(function (n) { catRow(n, 'out'); });
  blankCatRow('Needs categorising', 'out');
  var spentRow = totalRow('Total spent', spendStart, rows.length);

  section('INCOME');
  var incomeStart = rows.length + 1;
  incomeCats.forEach(function (n) { catRow(n, 'in'); });
  blankCatRow('Needs categorising', 'in');
  var incomeRow = totalRow('Total income', incomeStart, rows.length);

  section('BUDGET');
  var line = ['Net (income minus spent)'];
  monthCols.forEach(function (col) { line.push('=' + col + incomeRow + '-' + col + spentRow); });
  rows.push(line);
  // The budget for a month is the latest Budgets row for that month or before it.
  var hasBudgets = !!ss.getSheetByName(TABS.budgets);
  var budgetRow = rows.length + 1;
  line = ['Monthly budget'];
  monthCols.forEach(function (col) {
    line.push(hasBudgets
      ? '=IFERROR(VLOOKUP(TEXT(' + col + '$1,"yyyy-mm"),SORT(FILTER(Budgets!$A$2:$B,Budgets!$A$2:$A<>""),1,TRUE),2,TRUE),0)'
      : '=IFERROR(VALUE(VLOOKUP("monthly_allowance",Config!$A:$B,2,FALSE)),0)');
  });
  rows.push(line);
  var excludedRow = rows.length + 1;
  line = ['Not in budget (one-offs)'];
  monthCols.forEach(function (col) {
    line.push(t.exclude_from_budget
      ? '=SUMIFS(' + T('amount_sgd') + ',' + T('exclude_from_budget') + ',TRUE,' + T('direction') + ',"out",' + T('deleted') + ',FALSE,' + T('dup_of') + ',""' + notTransfer +
        ',' + T('datetime') + ',">="&' + col + '$1,' + T('datetime') + ',"<"&EDATE(' + col + '$1,1))' + linked('expense', '', col, true)
      : 0);
  });
  rows.push(line);
  line = ['Budget left'];
  monthCols.forEach(function (col) { line.push('=' + col + budgetRow + '-(' + col + spentRow + '-' + col + excludedRow + ')'); });
  rows.push(line);

  sheet.getRange(1, 1, rows.length, width).setValues(rows);
  sheet.getRange(1, 2, 1, SUMMARY_MONTHS).setNumberFormat('mmm yy');
  sheet.getRange(2, 2, rows.length - 1, width - 1).setNumberFormat('#,##0.00');
  sheet.getRange(1, 1, 1, width).setFontWeight('bold');
  [spentRow, incomeRow].forEach(function (r) { sheet.getRange(r, 1, 1, width).setFontWeight('bold'); });
  sheet.setFrozenRows(1);
  sheet.setFrozenColumns(1);
  sheet.setConditionalFormatRules([
    SpreadsheetApp.newConditionalFormatRule()
      .whenNumberLessThan(0)
      .setFontColor('#B42324')
      .setRanges([sheet.getRange(rows.length, 2, 1, SUMMARY_MONTHS)])
      .build(),
  ]);
  if (t.type) setConfigValue('summary_version', SUMMARY_VERSION);
  return rows.length;
}

/** Rebuilds the Summary tab once after an update changed its formulas. */
function ensureSummaryCurrent_(cfg) {
  if (!spreadsheet_().getSheetByName(TABS.tx) || headerMap_(tab_(TABS.tx)).type === undefined) return false;
  var from = Number((cfg || readConfig()).summary_version) || 0;
  if (from >= SUMMARY_VERSION) return false;
  // Version 4 (charts) adds the Grab category once, if you do not have it yet.
  if (from < 4) addCategoryIfMissing_('Grab', 'expense', '#0f9d9a');
  // Version 5 adds the rest_category column (appended at the end, nothing moves).
  if (from < 5) ensureTab_(TABS.tx, TX_HEADERS);
  buildSummary();
  return true;
}

function removeEmptyDefaultSheet_(ss) {
  ['Sheet1', 'Sheet 1'].forEach(function (name) {
    var s = ss.getSheetByName(name);
    if (s && s.getLastRow() === 0 && s.getLastColumn() === 0 && ss.getSheets().length > 1) ss.deleteSheet(s);
  });
}
