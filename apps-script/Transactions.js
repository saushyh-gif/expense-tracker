/**
 * Transactions.js
 * Business rules shared by email ingestion, the API and the Sheet edit trigger.
 */

/**
 * Builds a complete new transaction from partial input and appends it.
 * ctx (optional, for batch use): { table, rules, fx, config, byKey }
 * Returns { status: 'added' | 'duplicate', tx }.
 */
function insertTransaction_(input, ctx) {
  ctx = ctx || {};
  var table = ctx.table || readTable(TABS.tx);
  var rules = ctx.rules || readRules();
  var fx = ctx.fx || readFxRates();
  var cfg = ctx.config || readConfig();
  var now = nowSgtIso();

  var tx = {
    id: newId_(),
    datetime: toSgtIso(input.datetime) || now,
    amount: Math.abs(Number(input.amount)),
    currency: String(input.currency || 'SGD').toUpperCase(),
    direction: input.direction === 'in' ? 'in' : 'out',
    counterparty: String(input.counterparty || '').trim(),
    category: input.category || '',
    source: input.source || 'manual',
    account_last4: input.account_last4 || '',
    ref: input.ref || '',
    notes: input.notes || '',
    user_edited: input.user_edited === true,
    deleted: false,
    created_at: now,
    updated_at: now,
    amount_sgd: '',
    dup_of: '',
  };
  if (!(tx.amount > 0)) throw new Error('Amount must be a positive number');
  tx.dedupe_key = input.dedupe_key || (tx.source === 'manual' ? 'manual:' + tx.id : dedupeKey(tx));

  if (findRowByKey_(table, ctx, tx.dedupe_key)) return { status: 'duplicate', tx: null };

  var rule = !tx.category && !input.type ? matchRule(tx.counterparty, rules, tx.direction) : null;
  if (rule && rule.type !== 'transfer') tx.category = rule.category;
  var v2 = v2Defaults_(tx, input, cfg);
  Object.keys(v2).forEach(function (k) { tx[k] = v2[k]; });
  if (input.wallet_currency) tx.wallet_currency = String(input.wallet_currency).toUpperCase();
  ['to_account', 'to_currency', 'to_amount'].forEach(function (k) { if (input[k] !== undefined) tx[k] = input[k]; });
  if (rule && rule.type === 'transfer') {
    var tf = transferFromRule_(tx, rule.to_account);
    Object.keys(tf).forEach(function (k) { tx[k] = tf[k]; });
  }
  var fixed = transferConsistency_(tx);
  Object.keys(fixed).forEach(function (k) { tx[k] = fixed[k]; });
  tx.amount_sgd = sgdAmountFor_(tx, input.amount_sgd, fx);
  if (input.checkDuplicates !== false) {
    tx.dup_of = findLikelyDuplicate(tx, table.rows, { windowMinutes: Number(cfg.dup_window_minutes) || 10 });
  }

  appendObject(table, tx);
  if (ctx.byKey) ctx.byKey[tx.dedupe_key] = tx;
  return { status: 'added', tx: tx };
}

function findRowByKey_(table, ctx, key) {
  if (ctx.byKey) return ctx.byKey[key] || null;
  return findRow(table, 'dedupe_key', key);
}

function indexByKey_(table) {
  var byKey = {};
  table.rows.forEach(function (r) { if (r.dedupe_key) byKey[r.dedupe_key] = r; });
  return byKey;
}

function sgdAmountFor_(tx, explicitSgd, fx) {
  if (tx.currency === 'SGD') return tx.amount;
  var given = Number(explicitSgd);
  if (explicitSgd !== undefined && explicitSgd !== '' && explicitSgd !== null && isFinite(given) && given > 0) return Math.round(given * 100) / 100;
  var rate = fx && fx[tx.currency];
  return rate ? Math.round(tx.amount * rate * 100) / 100 : '';
}

/**
 * Fixes for a row typed by hand in the Sheet: id, timestamps, defaults, positive amount,
 * SGD amount. Returns a patch object (empty when nothing to fix).
 */
function rowFixes_(row, now) {
  var patch = {};
  var hasData = (row.amount !== '' && row.amount !== undefined) || (row.counterparty || '') !== '';
  if (!hasData) return patch;
  var isNew = !row.id;
  if (isNew) {
    patch.id = newId_();
    patch.created_at = now;
    patch.dedupe_key = 'manual:' + patch.id;
    if (!row.source) patch.source = 'sheet';
    patch.user_edited = true;
  }
  if (!row.dedupe_key && !isNew) patch.dedupe_key = 'manual:' + row.id;
  var amount = Number(row.amount);
  if (row.amount !== '' && isFinite(amount) && amount < 0) {
    patch.amount = -amount;
    patch.direction = 'out';
    amount = -amount;
  } else if (row.direction !== 'in' && row.direction !== 'out') {
    patch.direction = String(row.direction || '').toLowerCase() === 'in' ? 'in' : 'out';
  }
  if (!row.currency) patch.currency = 'SGD';
  var currency = String(patch.currency || row.currency || 'SGD').toUpperCase();
  if (row.currency && row.currency !== currency) patch.currency = currency;
  if (row.deleted === '' || row.deleted === undefined) patch.deleted = false;
  if (!isNew && (row.user_edited === '' || row.user_edited === undefined)) patch.user_edited = false;
  if (!row.datetime) patch.datetime = row.created_at || now;
  else if ((row._textDates || []).indexOf('datetime') !== -1) {
    // Text that looks like a date: store it as a real date so the Summary formulas count it.
    var iso = toSgtIso(row.datetime);
    if (iso) patch.datetime = iso;
  }
  if (currency === 'SGD' && row.amount !== '' && isFinite(amount) && Number(row.amount_sgd) !== amount) {
    patch.amount_sgd = amount;
  }
  if (Object.keys(patch).length && !isNew) patch.updated_at = now;
  if (isNew) patch.updated_at = now;
  return patch;
}

/**
 * Values for the v2 columns that are still blank: type from direction, the account (Spending,
 * or the card map for Apple Pay rows), the wallet currency and exclude_from_budget.
 * Only blanks are filled, so it never changes anything you set, and it does not count as an
 * edit (updated_at is left alone). input (optional) can carry explicit values for a new row.
 */
function v2Defaults_(row, input, cfg) {
  input = input || {};
  var patch = {};
  var blank = function (k) { return row[k] === '' || row[k] === undefined || row[k] === null; };
  if (blank('type')) {
    var t = String(input.type || '').toLowerCase();
    patch.type = TX_TYPES.indexOf(t) !== -1 ? t : (row.direction === 'in' ? 'income' : 'expense');
  }
  if (blank('account')) {
    patch.account = ACCOUNT_NAMES.indexOf(input.account) !== -1 ? input.account : accountForCard(cardFromNotes_(row.notes), cfg && cfg.card_account_map);
  }
  if (blank('wallet_currency')) patch.wallet_currency = String(row.currency || 'SGD').toUpperCase();
  if (blank('exclude_from_budget')) patch.exclude_from_budget = input.exclude_from_budget === true;
  return patch;
}

/** "Card: YouTrip" (written by the Apple Pay endpoint) -> "YouTrip". */
function cardFromNotes_(notes) {
  var m = String(notes || '').match(/(?:^|\n)\s*Card:\s*([^\n]+)/i);
  return m ? m[1].trim() : '';
}

/** Applies rowFixes_ and v2Defaults_ to every row of the Transactions tab. Returns how many rows changed. */
function fillMissingRows_(table, cfg) {
  table = table || readTable(TABS.tx);
  var now = nowSgtIso();
  var hasV2 = table.headers.indexOf('type') !== -1;
  if (hasV2 && !cfg) cfg = readConfig();
  var changed = 0;
  table.rows.forEach(function (row) {
    var patch = rowFixes_(row, now);
    if (Object.keys(patch).length) writeCells(table, row, patch);
    var hasData = row.id && ((row.amount !== '' && row.amount !== undefined) || (row.counterparty || '') !== '');
    var v2 = hasV2 && hasData ? v2Defaults_(row, null, cfg) : {};
    if (Object.keys(v2).length) writeCells(table, row, v2);
    if (Object.keys(patch).length || Object.keys(v2).length) changed++;
  });
  return changed;
}

/** Fills amount_sgd for foreign-currency rows; adds missing currencies to the FX tab. */
function fillFxAmounts_(table) {
  table = table || readTable(TABS.tx);
  var rates = readFxRates();
  var missing = {};
  table.rows.forEach(function (row) {
    var cur = String(row.currency || 'SGD').toUpperCase();
    if (cur === 'SGD' || row.amount_sgd !== '' || !(Number(row.amount) > 0)) return;
    if (rates[cur]) writeCells(table, row, { amount_sgd: Math.round(Number(row.amount) * rates[cur] * 100) / 100 });
    else missing[cur] = true;
  });
  Object.keys(missing).forEach(ensureFxRow_);
}

/** Adds a currency row with a live GOOGLEFINANCE rate formula, if it is not there yet. */
function ensureFxRow_(currency) {
  var cur = String(currency).toUpperCase();
  if (!/^[A-Z]{3}$/.test(cur)) return;
  var table = readTable(TABS.fx);
  if (findRow(table, 'currency', cur)) return;
  var rowNum = table.sheet.getLastRow() + 1;
  var col = table.headers.indexOf('rate_to_sgd') + 1;
  table.sheet.getRange(rowNum, 1).setValue(cur);
  table.sheet.getRange(rowNum, col).setFormula('=IFERROR(GOOGLEFINANCE("CURRENCY:"&A' + rowNum + '&"SGD"),"")');
  table.sheet.getRange(rowNum, table.headers.indexOf('note') + 1).setValue('Live rate. Type a number instead to fix the rate.');
}

/**
 * Applies one rule to every uncategorised, non-deleted row it matches (not transfers already).
 * rule: { pattern, category } or { pattern, type: 'transfer', to_account }, optional direction.
 * Returns how many rows changed.
 */
function applyRuleToUncategorised_(pattern, category, rule) {
  rule = rule || { pattern: pattern, category: category };
  var table = readTable(TABS.tx);
  var hasV2 = table.headers.indexOf('type') !== -1;
  var now = nowSgtIso();
  var n = 0;
  table.rows.forEach(function (row) {
    if (row.category || row.deleted === true || row.type === 'transfer') return;
    if (!matchRule(row.counterparty, [rule], row.direction)) return;
    if (rule.type === 'transfer') {
      if (!hasV2) return;
      var patch = transferFromRule_(row, rule.to_account);
      patch.updated_at = now;
      writeCells(table, row, patch);
    } else {
      writeCells(table, row, { category: rule.category, updated_at: now });
    }
    n++;
  });
  return n;
}

/**
 * A transfer between Spending (or the row's own account) and another account, from a payee
 * rule: money out goes to otherAccount, money in comes from it. Same currency on both sides.
 */
function transferFromRule_(row, otherAccount) {
  var own = row.account || 'Spending';
  var cur = String(row.currency || 'SGD').toUpperCase();
  var amount = Number(row.amount);
  if (row.direction === 'in') {
    return { type: 'transfer', category: '', account: otherAccount, wallet_currency: cur, to_account: own, to_currency: cur, to_amount: amount };
  }
  return { type: 'transfer', category: '', account: own, wallet_currency: row.wallet_currency || cur, to_account: otherAccount, to_currency: cur, to_amount: amount };
}

/**
 * Keeps a row's fields in step with its type. Transfers: no category, a to side (to_amount is
 * the amount when both sides use one currency), direction "in" only when money arrives in
 * Spending. Expense and income: no to side, direction from the type. Returns a patch.
 */
function transferConsistency_(row) {
  var p = {};
  var type = row.type;
  if (type === 'transfer') {
    if (row.category) p.category = '';
    var cur = String(row.currency || 'SGD').toUpperCase();
    if (!row.to_currency) p.to_currency = cur;
    var toCur = p.to_currency || String(row.to_currency).toUpperCase();
    if ((row.to_amount === '' || row.to_amount === undefined || row.to_amount === null) && toCur === cur) p.to_amount = Number(row.amount);
    var dir = row.to_account === 'Spending' && row.account !== 'Spending' ? 'in' : 'out';
    if (row.direction !== dir) p.direction = dir;
  } else if (type === 'expense' || type === 'income') {
    ['to_account', 'to_currency', 'to_amount'].forEach(function (k) { if (row[k] !== '' && row[k] !== undefined && row[k] !== null) p[k] = ''; });
    var d = type === 'income' ? 'in' : 'out';
    if (row.direction !== d) p.direction = d;
  }
  // "Keep the rest as income" only applies to a Split repayment.
  if (row.rest_category && !(type === 'income' && row.category === 'Split')) p.rest_category = '';
  return p;
}
