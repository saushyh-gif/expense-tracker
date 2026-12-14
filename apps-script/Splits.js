/**
 * Splits.js
 * Split repayments: a friend pays you back (an income row in the Split category) and you link
 * it to the expense(s) it covers. Your share of an expense is its SGD amount minus what is
 * linked to it; a repayment counts as income only for the part that is not linked.
 *
 * Only the links are stored (SplitLinks tab). Shares and totals are worked out from them every
 * time (web/js/money.js), never saved. Links to a deleted row are ignored, so deleting a row
 * pauses its links and Undo brings them back.
 *
 * Guard rails (also checked in the app):
 *  - the links from one repayment add up to at most its SGD amount
 *  - the links to one expense add up to at most its SGD amount
 *  - an edit that would take an amount below what is linked (or stop the row being an expense
 *    or a Split repayment) is refused unless the app sends trimLinks, which trims the newest
 *    links first.
 */

var SPLIT_CATEGORY = 'Split';
var LINKED_PREFIX = 'Linked to split repayments';

function readSplitLinks() {
  var t = tableIfExists_(TABS.splits);
  if (!t) return [];
  return t.rows
    .filter(function (r) { return r.id && r.expense_id && r.repayment_id && Number(r.amount_sgd) > 0; })
    .map(function (r) {
      return { id: r.id, expense_id: r.expense_id, repayment_id: r.repayment_id, amount_sgd: round2_(Number(r.amount_sgd)), created_at: r.created_at || '' };
    });
}

function round2_(n) { return Math.round(n * 100) / 100; }

/** SGD value of a row, or null while a foreign amount waits for its rate. */
function sgdValue_(row) {
  if (row.amount_sgd !== '' && row.amount_sgd !== null && row.amount_sgd !== undefined && isFinite(Number(row.amount_sgd))) return Number(row.amount_sgd);
  if (!row.currency || String(row.currency).toUpperCase() === 'SGD') return Number(row.amount) || 0;
  return null;
}

function rowType_(row) {
  var t = String(row.type || '').toLowerCase();
  if (t === 'expense' || t === 'income' || t === 'transfer') return t;
  return row.direction === 'in' ? 'income' : 'expense';
}

var isSplitExpense_ = function (row) { return rowType_(row) === 'expense'; };
var isSplitRepayment_ = function (row) { return rowType_(row) === 'income' && row.category === SPLIT_CATEGORY; };

/** Sum of live links on one side, skipping links whose other row is deleted. */
function linkedTotal_(links, field, id, liveIds, exceptId) {
  var other = field === 'expense_id' ? 'repayment_id' : 'expense_id';
  return round2_(links.reduce(function (s, l) {
    if (l[field] !== id || l.id === exceptId || !liveIds[l[other]]) return s;
    return s + l.amount_sgd;
  }, 0));
}

function liveIdMap_(txTable) {
  var m = {};
  txTable.rows.forEach(function (r) { if (r.id && r.deleted !== true) m[r.id] = r; });
  return m;
}

/**
 * Body: { repayment_id, expense_id, amount } (amount in SGD). Linking the same pair again
 * changes the amount of that link instead of adding a second one.
 */
function apiLinkSplit_(body) {
  ensureTab_(TABS.splits, SPLIT_HEADERS);
  var txTable = readTable(TABS.tx);
  var live = liveIdMap_(txTable);
  var rep = live[body.repayment_id] || fail_('Repayment not found');
  var exp = live[body.expense_id] || fail_('Expense not found');
  if (!isSplitRepayment_(rep)) fail_('Only money in with the Split category can be linked as a repayment');
  if (!isSplitExpense_(exp)) fail_('A repayment can only be linked to an expense');
  var amount = round2_(Number(body.amount));
  if (!(amount > 0)) fail_('Enter an amount above 0');
  var repSgd = sgdValue_(rep);
  var expSgd = sgdValue_(exp);
  if (repSgd === null || expSgd === null) fail_('Wait for the SGD amount of a foreign transaction before linking it');

  var table = readTable(TABS.splits);
  var links = readSplitLinks();
  var existing = null;
  table.rows.forEach(function (r) { if (r.repayment_id === rep.id && r.expense_id === exp.id) existing = r; });
  var except = existing ? existing.id : '';
  var repLeft = round2_(repSgd - linkedTotal_(links, 'repayment_id', rep.id, live, except));
  var expLeft = round2_(expSgd - linkedTotal_(links, 'expense_id', exp.id, live, except));
  if (amount > repLeft + 0.001) fail_('Only S$' + repLeft.toFixed(2) + ' of this repayment is left to link');
  if (amount > expLeft + 0.001) fail_('Only S$' + expLeft.toFixed(2) + ' of this expense is not repaid yet');

  var link;
  if (existing) {
    writeCells(table, existing, { amount_sgd: amount });
    link = { id: existing.id };
  } else {
    link = { id: 'sl_' + Utilities.getUuid().replace(/-/g, '').slice(0, 12), expense_id: exp.id, repayment_id: rep.id, amount_sgd: amount, created_at: nowSgtIso() };
    appendObject(table, link);
  }
  return { link: link, splitLinks: readSplitLinks() };
}

/** Body: { id } removes one link. Body: { ids: [...] } removes several (Undo of a trim). */
function apiUnlinkSplit_(body) {
  var table = tableIfExists_(TABS.splits);
  if (!table) return { splitLinks: [] };
  var ids = body.ids || [body.id];
  var rows = table.rows.filter(function (r) { return ids.indexOf(r.id) !== -1; });
  if (!rows.length && body.id) fail_('Not found');
  deleteRowsBottomUp_(table, rows);
  return { splitLinks: readSplitLinks() };
}

/** Puts links back exactly as they were (Undo). Body: { links: [{ id, expense_id, repayment_id, amount_sgd, created_at }] } */
function apiRestoreSplitLinks_(body) {
  ensureTab_(TABS.splits, SPLIT_HEADERS);
  var table = readTable(TABS.splits);
  var have = {};
  table.rows.forEach(function (r) { have[r.id] = r; });
  (body.links || []).forEach(function (l) {
    if (!l || !/^sl_[0-9a-f]{12}$/.test(String(l.id)) || !(Number(l.amount_sgd) > 0)) return;
    if (have[l.id]) { writeCells(table, have[l.id], { amount_sgd: round2_(Number(l.amount_sgd)) }); return; } // a trimmed link
    appendObject(table, { id: l.id, expense_id: String(l.expense_id), repayment_id: String(l.repayment_id), amount_sgd: round2_(Number(l.amount_sgd)), created_at: l.created_at || nowSgtIso() });
  });
  return { splitLinks: readSplitLinks() };
}

function deleteRowsBottomUp_(table, rows) {
  rows.map(function (r) { return r._row; }).sort(function (a, b) { return b - a; })
    .forEach(function (n) { table.sheet.deleteRow(n); });
}

/**
 * Called by apiUpdate_ before an edit is saved. If the edited row would no longer fit its links,
 * throws (so the app can ask first), or with trimLinks trims them. Returns the removed links.
 */
function enforceSplitLinksOnEdit_(row, merged, trimLinks) {
  var table = tableIfExists_(TABS.splits);
  if (!table || !table.rows.length) return [];
  var mine = table.rows.filter(function (r) { return r.expense_id === row.id || r.repayment_id === row.id; });
  if (!mine.length) return [];
  var asExpense = mine.filter(function (r) { return r.expense_id === row.id; });
  var asRepayment = mine.filter(function (r) { return r.repayment_id === row.id; });
  var keepRole = (asExpense.length ? isSplitExpense_(merged) : true) && (asRepayment.length ? isSplitRepayment_(merged) : true);
  var sgd = sgdValue_(merged);
  var total = round2_(mine.reduce(function (s, r) { return s + Number(r.amount_sgd); }, 0));
  var fits = keepRole && (sgd === null || total <= sgd + 0.001);
  if (fits) return [];
  if (!trimLinks) {
    fail_(LINKED_PREFIX + ' (S$' + total.toFixed(2) + '). ' + (keepRole ? 'The new amount is less than that.' : 'Changing this removes the links.'));
  }
  var removed = [];
  if (!keepRole) {
    removed = mine;
  } else {
    // Trim the newest links first until the total fits the new amount.
    var sorted = mine.slice().sort(function (a, b) { return String(b.created_at) < String(a.created_at) ? -1 : 1; });
    var over = round2_(total - sgd);
    sorted.forEach(function (r) {
      if (over <= 0.001) return;
      var amt = Number(r.amount_sgd);
      if (amt <= over + 0.001) { removed.push(r); over = round2_(over - amt); }
      else {
        removed.push({ id: r.id, expense_id: r.expense_id, repayment_id: r.repayment_id, amount_sgd: amt, created_at: r.created_at, trimmedTo: round2_(amt - over) });
        writeCells(table, r, { amount_sgd: round2_(amt - over) });
        over = 0;
      }
    });
  }
  deleteRowsBottomUp_(table, removed.filter(function (r) { return r.trimmedTo === undefined; }).map(function (r) {
    return table.rows.filter(function (x) { return x.id === r.id; })[0];
  }));
  return removed.map(function (r) {
    return { id: r.id, expense_id: r.expense_id, repayment_id: r.repayment_id, amount_sgd: round2_(Number(r.amount_sgd)), created_at: r.created_at || '', trimmedTo: r.trimmedTo };
  });
}
