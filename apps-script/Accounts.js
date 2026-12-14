/**
 * Accounts.js
 * Accounts and YouTrip wallets, the balances you enter (anchors) and the daily rate snapshot.
 *
 * Balances are never stored here. An anchor is "the real balance was X at this moment"; the app
 * works out today's balance from the latest anchor plus every transaction after it
 * (web/js/money.js). Removing a wallet only hides it (tracked = FALSE), so nothing is lost.
 */

var TRACKED_ACCOUNTS = ['Spending', 'YouTrip'];
var WALLET_CURRENCIES = ['SGD', 'JPY', 'USD', 'EUR', 'GBP', 'AUD', 'KRW', 'THB', 'MYR', 'CNY', 'HKD', 'TWD'];

function tableIfExists_(name) {
  return spreadsheet_().getSheetByName(name) ? readTable(name) : null;
}

function readAccounts() {
  var t = tableIfExists_(TABS.accounts);
  if (!t) return [];
  return t.rows
    .filter(function (r) { return r.account && r.currency; })
    .map(function (r) {
      return { account: String(r.account), currency: String(r.currency).toUpperCase(), tracked: r.tracked === true, sort: Number(r.sort) || 0 };
    })
    .sort(function (a, b) { return a.sort - b.sort; });
}

function readAnchors() {
  var t = tableIfExists_(TABS.anchors);
  if (!t) return [];
  return t.rows
    .filter(function (r) { return r.id && r.account && r.datetime && r.balance !== ''; })
    .map(function (r) {
      return { id: r.id, account: String(r.account), currency: String(r.currency).toUpperCase(), balance: Number(r.balance), datetime: r.datetime, note: r.note || '' };
    });
}

/** { JPY: 0.0089, ... } from the daily snapshot; falls back to the live rate if no snapshot yet. */
function readRateSnapshot() {
  var rates = {};
  readTable(TABS.fx).rows.forEach(function (r) {
    var cur = String(r.currency || '').toUpperCase();
    var snap = Number(r.snapshot);
    var live = Number(r.rate_to_sgd);
    if (!cur) return;
    if (r.snapshot !== '' && r.snapshot !== undefined && isFinite(snap) && snap > 0) rates[cur] = snap;
    else if (r.rate_to_sgd !== '' && isFinite(live) && live > 0) rates[cur] = live;
  });
  return rates;
}

/**
 * Copies every valid live rate into snapshot (with its time). A rate that is blank or an error
 * keeps its previous snapshot. Returns how many rates were copied.
 */
function snapshotRates() {
  ensureTab_(TABS.fx, FX_HEADERS); // adds the snapshot columns on Sheets made before v2
  var t = readTable(TABS.fx);
  var now = nowSgtIso();
  var n = 0;
  t.rows.forEach(function (r) {
    var live = Number(r.rate_to_sgd);
    if (!r.currency || r.rate_to_sgd === '' || !isFinite(live) || !(live > 0)) return;
    writeCells(t, r, { snapshot: live, as_of: now });
    n++;
  });
  if (n) setConfigValue('rates_as_of', now);
  return n;
}

/** Runs snapshotRates once a day (called by the 5-minute email job). */
function maybeSnapshotRates_(cfg) {
  var last = parseSgtMs((cfg || readConfig()).rates_as_of);
  if (isFinite(last) && Date.now() - last < 20 * 3600 * 1000) return 0;
  return snapshotRates();
}

// ---------- API ----------

function checkWallet_(account, currency) {
  if (TRACKED_ACCOUNTS.indexOf(account) === -1) fail_('Balances can be set for Spending and YouTrip only');
  var cur = String(currency || '').toUpperCase();
  if (!/^[A-Z]{3}$/.test(cur)) fail_('Currency must be a 3-letter code like SGD');
  var known = readAccounts().some(function (a) { return a.account === account && a.currency === cur && a.tracked; });
  if (!known) fail_('There is no ' + account + ' ' + cur + ' wallet');
  return cur;
}

/** "My real balance is X now": saves an anchor. Body: { account, currency, balance, note?, datetime? } */
function apiSetAnchor_(body) {
  var account = String(body.account || '');
  var currency = checkWallet_(account, body.currency);
  var balance = Number(body.balance);
  if (body.balance === '' || body.balance === null || body.balance === undefined || !isFinite(balance)) fail_('Balance must be a number');
  var datetime = body.datetime ? (toSgtIso(body.datetime) || fail_('Invalid date')) : nowSgtIso();
  var anchor = {
    id: 'an_' + Utilities.getUuid().replace(/-/g, '').slice(0, 12),
    account: account,
    currency: currency,
    balance: Math.round(balance * 100) / 100,
    datetime: datetime,
    note: String(body.note || '').slice(0, 200),
    created_at: nowSgtIso(),
  };
  appendObject(readTable(TABS.anchors), anchor);
  delete anchor.created_at;
  return { anchor: anchor, anchors: readAnchors() };
}

/** Undo for a balance you just saved. */
function apiDeleteAnchor_(body) {
  var t = readTable(TABS.anchors);
  var row = findRow(t, 'id', String(body.id || '')) || fail_('Not found');
  t.sheet.deleteRow(row._row);
  return { anchors: readAnchors() };
}

/** Adds a YouTrip wallet (or shows a hidden one again). Body: { currency } */
function apiSaveWallet_(body) {
  var cur = String(body.currency || '').toUpperCase();
  if (WALLET_CURRENCIES.indexOf(cur) === -1) fail_('Pick one of: ' + WALLET_CURRENCIES.join(', '));
  var t = readTable(TABS.accounts);
  var row = null;
  var maxSort = 0;
  t.rows.forEach(function (r) {
    maxSort = Math.max(maxSort, Number(r.sort) || 0);
    if (r.account === 'YouTrip' && String(r.currency).toUpperCase() === cur) row = r;
  });
  if (row) writeCells(t, row, { tracked: true });
  else appendObject(t, { account: 'YouTrip', currency: cur, tracked: true, sort: maxSort + 1 });
  return { accounts: readAccounts() };
}

/** Hides a YouTrip wallet. Its balances and transactions stay in the Sheet. Body: { currency } */
function apiRemoveWallet_(body) {
  var cur = String(body.currency || '').toUpperCase();
  if (cur === 'SGD') fail_('The YouTrip SGD wallet cannot be removed');
  var t = readTable(TABS.accounts);
  var row = null;
  t.rows.forEach(function (r) { if (r.account === 'YouTrip' && String(r.currency).toUpperCase() === cur) row = r; });
  if (!row) fail_('There is no YouTrip ' + cur + ' wallet');
  writeCells(t, row, { tracked: false });
  return { accounts: readAccounts() };
}
