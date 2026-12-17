/**
 * Api.js
 * JSON API for the web app and the iPhone Shortcut.
 *
 * Every call is a POST whose body is JSON text: { "secret": "...", "action": "...", ... }.
 * The web app sends it as text/plain so the browser skips the CORS preflight that
 * Apps Script cannot answer. The secret travels in the body, never in the URL.
 *
 * Responses are always JSON: { ok: true, ... } or { ok: false, error: "..." }.
 */

// Built on demand: handlers live in several files, and Apps Script loads files one by one.
function apiActions_() {
  return {
    ping: apiPing_,
    bootstrap: apiBootstrap_,
    add: apiAdd_,
    update: apiUpdate_,
    delete: apiDelete_,
    undelete: apiUndelete_,
    resolveDuplicate: apiResolveDuplicate_,
    saveCategory: apiSaveCategory_,
    deleteCategory: apiDeleteCategory_,
    saveRule: apiSaveRule_,
    deleteRule: apiDeleteRule_,
    setConfig: apiSetConfig_,
    wallet: apiWallet_,
    setAnchor: apiSetAnchor_,
    deleteAnchor: apiDeleteAnchor_,
    saveWallet: apiSaveWallet_,
    removeWallet: apiRemoveWallet_,
    linkSplit: apiLinkSplit_,
    unlinkSplit: apiUnlinkSplit_,
    restoreSplitLinks: apiRestoreSplitLinks_,
    setBudget: apiSetBudget_,
  };
}

var READ_ONLY_ACTIONS = ['ping', 'bootstrap'];
var EDITABLE_TX_FIELDS = ['datetime', 'amount', 'currency', 'direction', 'counterparty', 'category', 'notes', 'amount_sgd',
  'type', 'account', 'wallet_currency', 'to_account', 'to_currency', 'to_amount', 'exclude_from_budget', 'rest_category'];
var V2_INPUT_FIELDS = ['type', 'account', 'wallet_currency', 'to_account', 'to_currency', 'to_amount', 'exclude_from_budget'];
var EDITABLE_CONFIG = ['monthly_allowance', 'allowance_reset_day'];

function doGet() {
  return jsonOut_({ ok: true, service: 'expense-tracker', message: 'Send a POST with your secret.' });
}

function doPost(e) {
  var started = Date.now();
  var body = {};
  var res;
  try {
    body = parseBody_(e);
    res = handleRequest_(body);
  } catch (err) {
    console.error(err && err.stack ? err.stack : err);
    res = { ok: false, error: String(err && err.message ? err.message : err) };
  }
  logRequest_(body, res, Date.now() - started);
  return jsonOut_(res);
}

/**
 * One line per request in Apps Script's Executions page, so you can tell an app refresh
 * from an Apple Pay call. Logs only the action and the outcome: never the secret or the body.
 */
function logRequest_(body, res, ms) {
  var b = body || {};
  var line = {
    action: String(b.action || (b.merchant !== undefined ? 'wallet' : '') || 'none').slice(0, 40),
    format: b.__form ? 'form' : 'json',
    ok: !!(res && res.ok),
    ms: ms,
  };
  if (res && res.status) line.status = res.status;
  if (res && !res.ok && res.error) line.error = String(res.error).slice(0, 200);
  console.log('api ' + JSON.stringify(line));
}

function parseBody_(e) {
  var text = e && e.postData && e.postData.contents;
  if (text) {
    try { return JSON.parse(text); } catch (ignore) { /* fall through to form fields */ }
  }
  // Form bodies (Shortcuts "Request Body: Form") arrive as e.parameter.
  var params = (e && e.parameter) || {};
  var out = {};
  Object.keys(params).forEach(function (k) { out[k] = params[k]; });
  if (Object.keys(out).length) Object.defineProperty(out, '__form', { value: true });
  return out;
}

function handleRequest_(body) {
  if (!isAuthorised_(body.secret)) return { ok: false, error: 'unauthorised' };
  var action = body.action || (body.merchant !== undefined ? 'wallet' : '');
  var handler = apiActions_()[action];
  if (!handler) return { ok: false, error: 'unknown_action' };

  if (READ_ONLY_ACTIONS.indexOf(action) !== -1) return withOk_(handler(body));
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    return withOk_(handler(body));
  } finally {
    lock.releaseLock();
  }
}

function withOk_(result) {
  var out = { ok: true };
  Object.keys(result || {}).forEach(function (k) { out[k] = result[k]; });
  return out;
}

function isAuthorised_(given) {
  var expected = PropertiesService.getScriptProperties().getProperty('API_SECRET');
  if (!expected || typeof given !== 'string') return false;
  // Constant-time comparison: takes the same time however many characters match.
  var diff = given.length ^ expected.length;
  for (var i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i % Math.max(given.length, 1));
  return diff === 0;
}

function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function fail_(message) { throw new Error(message); }

// ---------- actions ----------

function apiPing_() { return { time: nowSgtIso() }; }

function apiBootstrap_() {
  var cfg = readConfig();
  var txs = readTable(TABS.tx).rows
    .filter(function (r) { return r.id && r.deleted !== true; })
    .map(publicTx)
    .sort(function (a, b) { return a.datetime < b.datetime ? 1 : a.datetime > b.datetime ? -1 : 0; });
  return {
    transactions: txs,
    categories: readCategories(),
    rules: readRules(),
    config: {
      monthly_allowance: Number(cfg.monthly_allowance) || 0,
      allowance_reset_day: Number(cfg.allowance_reset_day) || 1,
      last_ingest_at: cfg.last_ingest_at || '',
      rates_as_of: cfg.rates_as_of || '',
    },
    accounts: readAccounts(),
    anchors: readAnchors(),
    rates: readRateSnapshot(),
    splitLinks: readSplitLinks(),
    budgets: readBudgets(),
    serverTime: nowSgtIso(),
  };
}

function apiAdd_(body) {
  var input = body.tx || fail_('Missing tx');
  validateTxInput_(input, true);
  // The app sends a clientId per add. If a reply was lost and the app sends the same add
  // again, the saved row is returned instead of a second copy being made.
  var clientId = body.clientId === undefined ? '' : String(body.clientId);
  if (clientId && !/^[A-Za-z0-9_-]{6,64}$/.test(clientId)) fail_('Invalid clientId');
  var dedupe = clientId ? 'client:' + clientId : undefined;
  if (dedupe) {
    var saved = findRow(readTable(TABS.tx), 'dedupe_key', dedupe);
    if (saved) return { tx: publicTx(saved), rule: null, status: 'duplicate' };
  }
  var res = insertTransaction_({
    dedupe_key: dedupe,
    datetime: input.datetime || nowSgtIso(),
    amount: input.amount,
    currency: input.currency || 'SGD',
    direction: input.direction,
    counterparty: input.counterparty,
    category: input.category || '',
    notes: input.notes || '',
    amount_sgd: input.amount_sgd,
    source: 'manual',
    user_edited: true,
    type: input.type,
    account: input.account,
    wallet_currency: input.wallet_currency,
    to_account: input.to_account,
    to_currency: input.to_currency,
    to_amount: input.to_amount === '' || input.to_amount === undefined ? undefined : Number(input.to_amount),
    exclude_from_budget: input.exclude_from_budget === true,
  });
  var ruleResult = maybeRemember_(body, res.tx || input);
  return { tx: publicTx(res.tx), rule: ruleResult };
}

function apiUpdate_(body) {
  var table = readTable(TABS.tx);
  var row = findRow(table, 'id', body.id) || fail_('Not found');
  var input = body.patch || fail_('Missing patch');
  validateTxInput_(input, false);
  var patch = {};
  EDITABLE_TX_FIELDS.forEach(function (f) { if (input[f] !== undefined) patch[f] = input[f]; });
  if (patch.datetime !== undefined) patch.datetime = toSgtIso(patch.datetime) || fail_('Invalid date');
  if (patch.amount !== undefined) patch.amount = Math.abs(Number(patch.amount));
  if (patch.currency !== undefined) patch.currency = String(patch.currency).toUpperCase();
  ['wallet_currency', 'to_currency'].forEach(function (k) { if (patch[k]) patch[k] = String(patch[k]).toUpperCase(); });
  if (patch.to_amount !== undefined && patch.to_amount !== '') patch.to_amount = Math.abs(Number(patch.to_amount));
  if (patch.exclude_from_budget !== undefined) patch.exclude_from_budget = patch.exclude_from_budget === true;
  if (patch.rest_category !== undefined) {
    patch.rest_category = String(patch.rest_category || '');
    // Sheets set up before this column existed get it now (appended, nothing moves).
    if (headerMap_(tab_(TABS.tx)).rest_category === undefined) { ensureTab_(TABS.tx, TX_HEADERS); table = readTable(TABS.tx); row = findRow(table, 'id', body.id); }
  }
  // Type changes ("Mark as transfer", or back to an expense) keep the other fields in step.
  var merged = {};
  Object.keys(row).forEach(function (k) { merged[k] = row[k]; });
  Object.keys(patch).forEach(function (k) { merged[k] = patch[k]; });
  if (!merged.type) merged.type = merged.direction === 'in' ? 'income' : 'expense';
  checkTransfer_(merged);
  var fixes = transferConsistency_(merged);
  Object.keys(fixes).forEach(function (k) { patch[k] = fixes[k]; });
  var currency = patch.currency || row.currency || 'SGD';
  var amount = patch.amount !== undefined ? patch.amount : row.amount;
  if (currency === 'SGD') patch.amount_sgd = amount;
  else if ((patch.amount !== undefined || patch.currency !== undefined) && patch.amount_sgd === undefined) {
    patch.amount_sgd = sgdAmountFor_({ currency: currency, amount: amount }, '', readFxRates());
  }
  // Split links must still fit: refused (the app asks first) or trimmed with trimLinks.
  var after = {};
  Object.keys(row).forEach(function (k) { after[k] = row[k]; });
  Object.keys(patch).forEach(function (k) { after[k] = patch[k]; });
  var removedLinks = enforceSplitLinksOnEdit_(row, after, body.trimLinks === true);
  patch.user_edited = true;
  patch.updated_at = nowSgtIso();
  writeCells(table, row, patch);
  var ruleResult = maybeRemember_(body, row);
  var out = { tx: publicTx(row), rule: ruleResult };
  if (removedLinks.length) { out.removedLinks = removedLinks; out.splitLinks = readSplitLinks(); }
  return out;
}

function apiDelete_(body) { return setDeleted_(body.id, true); }
function apiUndelete_(body) { return setDeleted_(body.id, false); }

function setDeleted_(id, deleted) {
  var table = readTable(TABS.tx);
  var row = findRow(table, 'id', id) || fail_('Not found');
  writeCells(table, row, { deleted: deleted, user_edited: true, updated_at: nowSgtIso() });
  return { tx: publicTx(row) };
}

/**
 * keep: 'both'  -> not a duplicate, clear the flag
 *       'other' -> the flagged row is the duplicate: delete it, keep the original
 *       'this'  -> keep the flagged row, delete the original
 * Category and notes are carried over to the row you keep when it has none.
 */
function apiResolveDuplicate_(body) {
  var table = readTable(TABS.tx);
  var row = findRow(table, 'id', body.id) || fail_('Not found');
  var other = row.dup_of ? findRow(table, 'id', row.dup_of) : null;
  var now = nowSgtIso();
  if (body.keep === 'both' || !other) {
    writeCells(table, row, { dup_of: '', user_edited: true, updated_at: now });
    return { kept: [publicTx(row)] };
  }
  var keep = body.keep === 'this' ? row : other;
  var drop = keep === row ? other : row;
  var carry = { updated_at: now, user_edited: true };
  if (!keep.category && drop.category) carry.category = drop.category;
  if (!keep.notes && drop.notes) carry.notes = drop.notes;
  if (keep === row) carry.dup_of = '';
  writeCells(table, keep, carry);
  writeCells(table, drop, { deleted: true, dup_of: '', user_edited: true, updated_at: now });
  return { kept: [publicTx(keep)], deleted: [publicTx(drop)] };
}

function isSystemCategory_(name) {
  return SYSTEM_CATEGORIES.some(function (c) { return c[0] === name; });
}

function apiSaveCategory_(body) {
  var name = String(body.name || '').trim() || fail_('Name is required');
  if (body.oldName && isSystemCategory_(String(body.oldName)) && String(body.oldName) !== name) fail_(body.oldName + ' is built in and cannot be renamed');
  if (isSystemCategory_(name) && body.type && body.type !== 'income') fail_(name + ' is built in and must stay an income category');
  var type = ['expense', 'income', 'both'].indexOf(body.type) !== -1 ? body.type : 'expense';
  var budget = body.budget === '' || body.budget === null || body.budget === undefined ? '' : Number(body.budget);
  if (budget !== '' && !(budget >= 0)) fail_('Budget must be a positive number');
  var colour = /^#[0-9a-f]{6}$/i.test(body.colour || '') ? body.colour : '#6B7280';
  var cats = readTable(TABS.categories);
  var oldName = body.oldName ? String(body.oldName) : name;
  var existing = findRow(cats, 'name', oldName);
  if (oldName !== name && findRow(cats, 'name', name)) fail_('A category with that name already exists');
  var values = { name: name, type: type, colour: colour, budget: budget };
  if (existing) writeCells(cats, existing, values); else appendObject(cats, values);
  var renamed = 0;
  if (existing && oldName !== name) renamed = renameCategoryEverywhere_(oldName, name);
  buildSummary();
  return { categories: readCategories(), renamed: renamed };
}

function renameCategoryEverywhere_(from, to) {
  var n = 0;
  var tx = readTable(TABS.tx);
  tx.rows.forEach(function (r) { if (r.category === from) { writeCells(tx, r, { category: to }); n++; } });
  var rules = readTable(TABS.rules);
  rules.rows.forEach(function (r) { if (r.category === from) writeCells(rules, r, { category: to }); });
  return n;
}

function apiDeleteCategory_(body) {
  var name = String(body.name || '');
  var reassign = body.reassignTo ? String(body.reassignTo) : '';
  if (isSystemCategory_(name)) fail_(name + ' is built in and cannot be deleted');
  var cats = readTable(TABS.categories);
  var row = findRow(cats, 'name', name) || fail_('Not found');
  if (reassign && !findRow(cats, 'name', reassign)) fail_('Unknown category ' + reassign);
  var tx = readTable(TABS.tx);
  var moved = 0;
  tx.rows.forEach(function (r) { if (r.category === name) { writeCells(tx, r, { category: reassign }); moved++; } });
  var rules = readTable(TABS.rules);
  rules.rows.filter(function (r) { return r.category === name; })
    .sort(function (a, b) { return b._row - a._row; })
    .forEach(function (r) { rules.sheet.deleteRow(r._row); });
  cats.sheet.deleteRow(row._row);
  buildSummary();
  return { categories: readCategories(), rules: readRules(), moved: moved };
}

function apiSaveRule_(body) {
  var res = saveRule_(body.pattern, body.category, body.applyToExisting !== false, body.type === 'transfer' ? { type: 'transfer', to_account: body.to_account } : null);
  return { rules: readRules(), applied: res.applied };
}

/** transfer (optional): { type: 'transfer', to_account } makes a "this payee is a transfer" rule. */
function saveRule_(pattern, category, applyToExisting, transfer) {
  var p = String(pattern || '').trim() || fail_('Pattern is required');
  var cat = '';
  if (transfer) {
    if (ACCOUNT_NAMES.indexOf(transfer.to_account) === -1) fail_('Pick the account the money goes to');
  } else {
    cat = String(category || '').trim() || fail_('Category is required');
    if (!findRow(readTable(TABS.categories), 'name', cat)) fail_('Unknown category ' + cat);
  }
  var table = readTable(TABS.rules);
  var key = normaliseName(p);
  var existing = null;
  table.rows.forEach(function (r) {
    if (r.direction) return; // direction-specific rules (money in / out) are edited in the Sheet
    if (r.pattern === p || (key && normaliseName(r.pattern) === key && !/^\//.test(p))) existing = r;
  });
  var values = { pattern: p, category: cat, type: transfer ? 'transfer' : '', to_account: transfer ? transfer.to_account : '' };
  if (existing) writeCells(table, existing, values);
  else { values.created_at = nowSgtIso(); appendObject(table, values); }
  var rule = transfer ? { pattern: p, category: '', type: 'transfer', to_account: transfer.to_account } : { pattern: p, category: cat };
  return { applied: applyToExisting ? applyRuleToUncategorised_(p, cat, rule) : 0 };
}

function apiDeleteRule_(body) {
  var table = readTable(TABS.rules);
  var row = findRow(table, 'pattern', String(body.pattern || '')) || fail_('Not found');
  table.sheet.deleteRow(row._row);
  return { rules: readRules() };
}

function apiSetConfig_(body) {
  if (EDITABLE_CONFIG.indexOf(body.key) === -1) fail_('This setting cannot be changed from the app');
  var v = Number(body.value);
  if (body.key === 'monthly_allowance' && !(v >= 0)) fail_('Allowance must be 0 or more');
  if (body.key === 'allowance_reset_day' && !(v >= 1 && v <= 28 && Math.floor(v) === v)) fail_('Reset day must be 1 to 28');
  setConfigValue(body.key, v);
  return { key: body.key, value: v };
}

/**
 * "Always use this for this payee": saves a rule when the request asks for it. For a transfer
 * the rule says "this payee is a transfer to (or from) that account" instead of a category.
 */
function maybeRemember_(body, tx) {
  if (!body.rememberCategory || !tx || !tx.counterparty) return null;
  var pattern = rulePatternFor(tx.counterparty);
  if (!pattern) return null;
  if (tx.type === 'transfer') {
    var own = tx.direction === 'in' ? tx.to_account : tx.account;
    var other = tx.direction === 'in' ? tx.account : tx.to_account;
    if (own !== 'Spending' || ACCOUNT_NAMES.indexOf(other) === -1) return null;
    var t = saveRule_(pattern, '', true, { type: 'transfer', to_account: other });
    return { pattern: pattern, type: 'transfer', to_account: other, applied: t.applied };
  }
  if (!tx.category) return null;
  var res = saveRule_(pattern, tx.category, true);
  return { pattern: pattern, category: tx.category, applied: res.applied };
}

/** A transfer needs two different wallets and, across currencies, the amount that arrived. */
function checkTransfer_(t) {
  if (t.type !== 'transfer') return;
  if (ACCOUNT_NAMES.indexOf(t.to_account) === -1) fail_('Pick where the money went');
  var from = (t.account || 'Spending') + '|' + String(t.wallet_currency || t.currency || 'SGD').toUpperCase();
  var to = t.to_account + '|' + String(t.to_currency || t.currency || 'SGD').toUpperCase();
  if (from === to) fail_('A transfer needs two different accounts or wallets');
  var toCur = String(t.to_currency || t.currency || 'SGD').toUpperCase();
  if (toCur !== String(t.currency || 'SGD').toUpperCase() && !(Number(t.to_amount) > 0)) fail_('Enter the amount that arrived in ' + toCur);
}

function validateTxInput_(input, isNew) {
  if (isNew || input.amount !== undefined) {
    var a = Number(input.amount);
    if (!(isFinite(a) && a !== 0)) fail_('Amount must be a number above 0');
  }
  if (input.direction !== undefined && input.direction !== 'in' && input.direction !== 'out') fail_('Direction must be in or out');
  if (input.currency !== undefined && !/^[A-Za-z]{3}$/.test(String(input.currency))) fail_('Currency must be a 3-letter code like SGD');
  if (input.datetime !== undefined && input.datetime !== '' && !toSgtIso(input.datetime)) fail_('Invalid date');
  if (input.type !== undefined && input.type !== '' && TX_TYPES.indexOf(input.type) === -1) fail_('Type must be expense, income or transfer');
  ['account', 'to_account'].forEach(function (k) {
    if (input[k] !== undefined && input[k] !== '' && ACCOUNT_NAMES.indexOf(input[k]) === -1) fail_('Account must be ' + ACCOUNT_NAMES.join(', '));
  });
  ['wallet_currency', 'to_currency'].forEach(function (k) {
    if (input[k] !== undefined && input[k] !== '' && !/^[A-Za-z]{3}$/.test(String(input[k]))) fail_('Currency must be a 3-letter code like SGD');
  });
  if (input.to_amount !== undefined && input.to_amount !== '' && !(Number(input.to_amount) > 0)) fail_('The amount that arrived must be above 0');
  if (input.rest_category) {
    var restCat = readCategories().filter(function (c) { return c.name === input.rest_category; })[0];
    if (!restCat || restCat.type === 'expense' || restCat.name === 'Split') fail_('Keep the rest as an income category other than Split');
  }
  if (isNew && input.type === 'transfer') checkTransfer_(input);
  if (input.category) {
    var known = readCategories().some(function (c) { return c.name === input.category; });
    if (!known) fail_('Unknown category ' + input.category);
  }
}
