/**
 * Migrate.js
 * One-off upgrade of a v1 Sheet to v2. Run migrateV2() once from the Apps Script editor.
 *
 * What it does, in order:
 *  1. Checks what needs changing. If nothing does, it stops (no backup, no writes).
 *  2. Makes a full backup copy of the spreadsheet in your Drive and logs its link. If Drive
 *     refuses the copy, every tab is copied inside this file as a hidden "bak_..." tab instead.
 *     If both fail, it stops before changing anything.
 *  3. Runs setupSheet(): new columns at the end of Transactions and PayeeRules, the new tabs
 *     (Accounts, BalanceAnchors, Budgets, SplitLinks) and the Split category.
 *  4. Renames the two old combined categories, as you asked:
 *       "Allowance and transfers" -> Allowance
 *       "Friends and splits"      -> Split (money in) and Friends (money out)
 *     in the Categories tab, on transactions and in payee rules. A rule for the old friends
 *     category becomes two rules: money in -> Split, money out -> Friends.
 *  5. Fills only blank v2 cells on every row (type, account, wallet_currency,
 *     exclude_from_budget). Existing values are never changed and no row is deleted.
 *  6. Moves monthly_allowance (if above 0) into the Budgets tab as this month's budget.
 *
 * Safe to run twice: the second run finds nothing to change and does nothing.
 */

var LEGACY_CATEGORY_MAP = {
  'Allowance and transfers': { name: 'Allowance', type: 'income', in: 'Allowance', out: 'Allowance' },
  'Friends and splits': { name: 'Friends', type: 'both', in: 'Split', out: 'Friends' },
};

function migrateV2() {
  var lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    var plan = migrationPlan_();
    if (!plan.needed) {
      var done = { status: 'nothing to do', plan: plan };
      console.log('migrateV2: ' + JSON.stringify(done));
      return done;
    }
    var backup = backupSpreadsheet_();
    console.log('migrateV2 backup: ' + JSON.stringify(backup));

    setupSheet();
    var renamed = migrateLegacyCategories_();
    var filled = fillMissingRows_(readTable(TABS.tx), readConfig());
    var budget = migrateAllowanceToBudget_();
    buildSummary();
    setConfigValue('schema_version', 2);
    setConfigValue('migrated_at', nowSgtIso());
    setConfigValue('last_backup', backup.url || ('tabs: ' + backup.tabs.join(', ')));

    var result = { status: 'migrated', backup: backup, plan: plan, renamed: renamed, rowsFilled: filled, budget: budget };
    console.log('migrateV2: ' + JSON.stringify(result));
    return result;
  } finally {
    lock.releaseLock();
  }
}

/** Read-only check of what migrateV2 would change. */
function migrationPlan_() {
  var ss = spreadsheet_();
  var plan = { missingTabs: [], missingColumns: [], legacyCategories: 0, legacyTxRows: 0, legacyRules: 0, rowsToFill: 0, txRows: 0 };
  [TABS.accounts, TABS.anchors, TABS.budgets, TABS.splits].forEach(function (name) {
    if (!ss.getSheetByName(name)) plan.missingTabs.push(name);
  });
  var tx = readTable(TABS.tx);
  plan.txRows = tx.rows.length;
  TX_HEADERS.forEach(function (h) { if (tx.headers.indexOf(h) === -1) plan.missingColumns.push('Transactions.' + h); });
  var rulesTable = readTable(TABS.rules);
  RULE_HEADERS.forEach(function (h) { if (rulesTable.headers.indexOf(h) === -1) plan.missingColumns.push('PayeeRules.' + h); });

  var legacy = Object.keys(LEGACY_CATEGORY_MAP);
  var catTable = readTable(TABS.categories);
  catTable.rows.forEach(function (r) {
    // An old row whose new name already exists is left alone (never deleted), so it does not count.
    if (legacy.indexOf(r.name) !== -1 && !findRow(catTable, 'name', LEGACY_CATEGORY_MAP[r.name].name)) plan.legacyCategories++;
  });
  rulesTable.rows.forEach(function (r) { if (legacy.indexOf(r.category) !== -1) plan.legacyRules++; });
  tx.rows.forEach(function (r) {
    if (legacy.indexOf(r.category) !== -1) plan.legacyTxRows++;
    var hasData = r.id && ((r.amount !== '' && r.amount !== undefined) || (r.counterparty || '') !== '');
    if (hasData && ['type', 'account', 'wallet_currency', 'exclude_from_budget'].some(function (k) { return r[k] === '' || r[k] === undefined; })) plan.rowsToFill++;
  });
  if (!findRow(readTable(TABS.categories), 'name', 'Split')) plan.missingColumns.push('Categories.Split');
  plan.needed = plan.missingTabs.length + plan.missingColumns.length + plan.legacyCategories + plan.legacyTxRows + plan.legacyRules + plan.rowsToFill > 0;
  return plan;
}

/**
 * Full copy of the spreadsheet in Drive, named "<name> backup YYYY-MM-DD HHmm".
 * Fallback: hidden copies of every tab inside this file. Throws if neither works.
 */
function backupSpreadsheet_() {
  var ss = spreadsheet_();
  var stamp = Utilities.formatDate(new Date(), 'Asia/Singapore', 'yyyy-MM-dd HHmm');
  var name = ss.getName() + ' backup ' + stamp;
  try {
    var copy = ss.copy(name);
    return { kind: 'file', name: name, url: copy.getUrl(), id: copy.getId() };
  } catch (e) {
    console.warn('Drive copy failed, backing up tabs inside the file instead: ' + e);
    var tabs = [];
    var prefix = 'bak_' + stamp.replace(/\D/g, '') + '_';
    ss.getSheets().forEach(function (sheet) {
      if (/^bak_/.test(sheet.getName())) return;
      var c = sheet.copyTo(ss);
      c.setName(prefix + sheet.getName());
      c.hideSheet();
      tabs.push(c.getName());
    });
    if (!tabs.length) throw new Error('Backup failed: ' + e);
    return { kind: 'tabs', tabs: tabs, reason: String(e && e.message ? e.message : e) };
  }
}

/** Renames the old combined categories everywhere. Returns counts. */
function migrateLegacyCategories_() {
  var out = { categories: 0, transactions: 0, rules: 0 };
  var cats = readTable(TABS.categories);
  Object.keys(LEGACY_CATEGORY_MAP).forEach(function (oldName) {
    var to = LEGACY_CATEGORY_MAP[oldName];
    var row = findRow(cats, 'name', oldName);
    // If the new name already exists, the old row is left in place (never deleted) and unused.
    if (!row || findRow(cats, 'name', to.name)) return;
    writeCells(cats, row, { name: to.name, type: to.type });
    out.categories++;
  });

  var tx = readTable(TABS.tx);
  var now = nowSgtIso();
  tx.rows.forEach(function (r) {
    var to = LEGACY_CATEGORY_MAP[r.category];
    if (!to) return;
    // A category rename you asked for: the row keeps every other value, including user_edited.
    writeCells(tx, r, { category: r.direction === 'in' ? to['in'] : to.out, updated_at: now });
    out.transactions++;
  });

  var rules = readTable(TABS.rules);
  rules.rows.slice().forEach(function (r) {
    var to = LEGACY_CATEGORY_MAP[r.category];
    if (!to) return;
    if (to['in'] === to.out) {
      writeCells(rules, r, { category: to.out });
    } else {
      var dir = String(r.direction || '').toLowerCase();
      if (dir === 'in' || dir === 'out') {
        writeCells(rules, r, { category: to[dir] });
      } else {
        writeCells(rules, r, { category: to.out, direction: 'out' });
        appendObject(rules, { pattern: r.pattern, category: to['in'], created_at: r.created_at || now, direction: 'in' });
      }
    }
    out.rules++;
  });
  return out;
}

/** monthly_allowance becomes the first Budgets row (this month) when Budgets is empty. */
function migrateAllowanceToBudget_() {
  var amount = Number(readConfig().monthly_allowance) || 0;
  var budgets = readTable(TABS.budgets);
  if (!(amount > 0) || budgets.rows.length) return null;
  var month = nowSgtIso().slice(0, 7);
  appendObject(budgets, { month: month, amount: amount, updated_at: nowSgtIso() });
  return { month: month, amount: amount };
}
