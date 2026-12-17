/**
 * Repo.js
 * The only file that reads and writes Sheet cells for data tabs.
 * Columns are always found by their header name, so you can add columns or reorder them
 * in the Sheet without breaking the code.
 */

var TABS = {
  tx: 'Transactions',
  categories: 'Categories',
  rules: 'PayeeRules',
  processed: 'ProcessedMessages',
  config: 'Config',
  fx: 'FX',
  summary: 'Summary',
  accounts: 'Accounts',
  anchors: 'BalanceAnchors',
  budgets: 'Budgets',
  splits: 'SplitLinks',
};

// To add a field: append its name here, then run setupSheet() again (see docs/MODIFY.md).
var TX_HEADERS = [
  'id', 'datetime', 'amount', 'currency', 'direction', 'counterparty', 'category', 'source',
  'account_last4', 'ref', 'dedupe_key', 'notes', 'user_edited', 'deleted', 'created_at', 'updated_at',
  'amount_sgd', 'dup_of',
  // v2 (added by migrateV2, see docs/MODIFY.md). Transfers use account/currency/amount as the
  // "from" side and to_account/to_currency/to_amount as the "to" side.
  'type', 'account', 'wallet_currency', 'to_account', 'to_currency', 'to_amount', 'exclude_from_budget',
  // A Split repayment that paid back more than its expenses: the income category the unlinked
  // rest counts under (for example Allowance). Blank: the rest waits in "Needs linking".
  'rest_category',
];
var CATEGORY_HEADERS = ['name', 'type', 'colour', 'budget'];
var RULE_HEADERS = ['pattern', 'category', 'created_at', 'direction', 'type', 'to_account'];
var PROCESSED_HEADERS = ['message_id', 'processed_at', 'result', 'tx_id'];
var CONFIG_HEADERS = ['key', 'value', 'description'];
// rate_to_sgd is live (GOOGLEFINANCE) or a number you typed; snapshot/as_of is the copy taken
// once a day for balances, so the total does not jump around during the day.
var FX_HEADERS = ['currency', 'rate_to_sgd', 'note', 'snapshot', 'as_of'];
var ACCOUNT_HEADERS = ['account', 'currency', 'tracked', 'sort'];
var ANCHOR_HEADERS = ['id', 'account', 'currency', 'balance', 'datetime', 'note', 'created_at'];
var BUDGET_HEADERS = ['month', 'amount', 'updated_at'];
var SPLIT_HEADERS = ['id', 'expense_id', 'repayment_id', 'amount_sgd', 'created_at'];

// Money lives in one of these. YouTrip holds one wallet per currency (rows in Accounts).
var ACCOUNT_NAMES = ['Spending', 'YouTrip', 'Savings'];
var TX_TYPES = ['expense', 'income', 'transfer'];

var DATE_FIELDS = ['datetime', 'created_at', 'updated_at', 'processed_at', 'as_of'];
var NUMBER_FIELDS = ['amount', 'amount_sgd', 'budget', 'rate_to_sgd', 'to_amount', 'balance', 'sort', 'snapshot'];
var BOOL_FIELDS = ['user_edited', 'deleted', 'exclude_from_budget', 'tracked'];

function spreadsheet_() { return SpreadsheetApp.getActive(); }

function tab_(name) {
  var s = spreadsheet_().getSheetByName(name);
  if (!s) throw new Error('Missing tab "' + name + '". Run setupSheet() first.');
  return s;
}

/** Reads a whole tab into { sheet, headers, rows }. Each row is an object with a _row number. */
function readTable(name) {
  var sheet = tab_(name);
  var lastRow = sheet.getLastRow();
  var lastCol = sheet.getLastColumn();
  if (lastRow < 1 || lastCol < 1) return { name: name, sheet: sheet, headers: [], rows: [] };
  var values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  var headers = values[0].map(function (h) { return String(h).trim(); });
  var rows = [];
  for (var i = 1; i < values.length; i++) {
    var raw = values[i];
    if (!raw.some(function (v) { return v !== '' && v !== null; })) continue;
    rows.push(rowFromValues_(headers, raw, i + 1));
  }
  return { name: name, sheet: sheet, headers: headers, rows: rows };
}

/**
 * One sheet row -> object. _textDates lists date columns that hold text instead of a real
 * date (for example pasted from another app), so they can be converted.
 */
function rowFromValues_(headers, raw, rowNum) {
  var obj = { _row: rowNum, _textDates: [] };
  for (var c = 0; c < headers.length; c++) {
    var h = headers[c];
    if (!h) continue;
    obj[h] = fromCell_(h, raw[c]);
    if (DATE_FIELDS.indexOf(h) !== -1 && typeof raw[c] === 'string' && raw[c] !== '') obj._textDates.push(h);
  }
  return obj;
}

function fromCell_(key, v) {
  // Budget months are "YYYY-MM" text; Sheets may have turned one into a date.
  if (key === 'month' && Object.prototype.toString.call(v) === '[object Date]') return toSgtIso(v).slice(0, 7);
  if (DATE_FIELDS.indexOf(key) !== -1) return v === '' ? '' : (toSgtIso(v) || String(v));
  if (BOOL_FIELDS.indexOf(key) !== -1) return v === true || String(v).toUpperCase() === 'TRUE' ? true : (v === '' ? '' : false);
  if (NUMBER_FIELDS.indexOf(key) !== -1) {
    if (v === '' || v === null) return '';
    var n = typeof v === 'number' ? v : parseFloat(String(v).replace(/[^0-9.\-]/g, ''));
    return isFinite(n) ? n : '';
  }
  if (v === null || v === undefined) return '';
  if (Object.prototype.toString.call(v) === '[object Date]') return toSgtIso(v);
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  return String(v);
}

function toCell_(key, v) {
  if (v === undefined || v === null) return '';
  if (DATE_FIELDS.indexOf(key) !== -1) {
    if (v === '') return '';
    var ms = parseSgtMs(v);
    return isFinite(ms) ? new Date(ms) : String(v);
  }
  if (BOOL_FIELDS.indexOf(key) !== -1) return v === true || String(v).toUpperCase() === 'TRUE';
  if (NUMBER_FIELDS.indexOf(key) !== -1) {
    if (v === '') return '';
    var n = Number(v);
    if (!isFinite(n)) return '';
    return key === 'rate_to_sgd' || key === 'snapshot' ? n : Math.round(n * 100) / 100;
  }
  return String(v);
}

/** Appends one object as a new row; unknown keys are ignored. Returns the row number. */
function appendObject(table, obj) {
  var row = table.headers.map(function (h) { return h ? toCell_(h, obj[h]) : ''; });
  var rowNum = table.sheet.getLastRow() + 1;
  table.sheet.getRange(rowNum, 1, 1, row.length).setValues([row]);
  var copy = {};
  Object.keys(obj).forEach(function (k) { copy[k] = obj[k]; });
  copy._row = rowNum;
  table.rows.push(copy);
  return rowNum;
}

/** Appends many objects in one write (used for the ProcessedMessages log). */
function appendObjects(table, objs) {
  if (!objs.length) return;
  var data = objs.map(function (obj) {
    return table.headers.map(function (h) { return h ? toCell_(h, obj[h]) : ''; });
  });
  var start = table.sheet.getLastRow() + 1;
  table.sheet.getRange(start, 1, data.length, table.headers.length).setValues(data);
}

/**
 * Writes only the given fields of one row, cell by cell, so a concurrent edit you make
 * in another column of the same row is never overwritten.
 */
function writeCells(table, rowObj, patch) {
  Object.keys(patch).forEach(function (key) {
    var col = table.headers.indexOf(key);
    if (col === -1) return;
    table.sheet.getRange(rowObj._row, col + 1).setValue(toCell_(key, patch[key]));
    rowObj[key] = patch[key];
  });
}

function findRow(table, field, value) {
  for (var i = 0; i < table.rows.length; i++) if (table.rows[i][field] === value) return table.rows[i];
  return null;
}

/** Public shape of a transaction for the API (no internal _row). */
function publicTx(row) {
  var out = {};
  TX_HEADERS.forEach(function (h) { out[h] = row[h] === undefined ? '' : row[h]; });
  out.amount = row.amount === '' ? 0 : Number(row.amount);
  out.user_edited = row.user_edited === true;
  out.deleted = row.deleted === true;
  out.exclude_from_budget = row.exclude_from_budget === true;
  out.to_amount = row.to_amount === '' || row.to_amount === undefined ? '' : Number(row.to_amount);
  return out;
}

// ---------- settings tabs ----------

function readConfig() {
  var cfg = {};
  readTable(TABS.config).rows.forEach(function (r) {
    if (!r.key) return;
    var v = r.value;
    // Sheets may turn typed text into a date or TRUE/FALSE; normalise back.
    if (Object.prototype.toString.call(v) === '[object Date]') v = toSgtIso(v);
    else if (typeof v === 'boolean') v = v ? 'TRUE' : 'FALSE';
    else if (v !== '' && !isNaN(Number(v))) v = Number(v);
    cfg[String(r.key).trim()] = v;
  });
  return cfg;
}

function setConfigValue(key, value) {
  var table = readTable(TABS.config);
  var row = findRow(table, 'key', key);
  if (row) writeCells(table, row, { value: value });
  else appendObject(table, { key: key, value: value, description: '' });
}

function readCategories() {
  return readTable(TABS.categories).rows
    .filter(function (r) { return r.name; })
    .map(function (r) {
      return { name: r.name, type: r.type || 'expense', colour: r.colour || '#6B7280', budget: r.budget === '' ? '' : Number(r.budget) };
    });
}

function readRules() {
  return readTable(TABS.rules).rows
    .filter(function (r) { return r.pattern && (r.category || (String(r.type).toLowerCase() === 'transfer' && r.to_account)); })
    .map(function (r) {
      var rule = { pattern: r.pattern, category: r.category || '' };
      var dir = String(r.direction || '').trim().toLowerCase();
      if (dir === 'in' || dir === 'out') rule.direction = dir;
      if (String(r.type || '').toLowerCase() === 'transfer' && ACCOUNT_NAMES.indexOf(r.to_account) !== -1) {
        rule.type = 'transfer';
        rule.to_account = r.to_account;
      }
      return rule;
    });
}

/** { JPY: 0.0089, ... } from the FX tab (only cells that already hold a number). */
function readFxRates() {
  var rates = {};
  readTable(TABS.fx).rows.forEach(function (r) {
    var rate = Number(r.rate_to_sgd);
    if (r.currency && r.rate_to_sgd !== '' && isFinite(rate) && rate > 0) rates[String(r.currency).toUpperCase()] = rate;
  });
  return rates;
}

function newId_() {
  return 'tx_' + Utilities.getUuid().replace(/-/g, '').slice(0, 12);
}
