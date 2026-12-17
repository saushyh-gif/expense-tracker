/**
 * Triggers.js
 * - installTriggers(): run once; creates the 5-minute email check.
 * - setupSecret() / rotateSecret(): create or replace the API secret.
 * - onEdit(e): runs automatically when you edit the Transactions tab by hand.
 */

// Editing one of these columns by hand marks the row as yours (user_edited = TRUE),
// so email ingestion will never change it.
var USER_EDITABLE_FIELDS = ['datetime', 'amount', 'currency', 'direction', 'counterparty', 'category', 'notes', 'amount_sgd', 'deleted',
  'type', 'account', 'wallet_currency', 'to_account', 'to_currency', 'to_amount', 'exclude_from_budget', 'rest_category'];

function installTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'ingestEmails') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('ingestEmails').timeBased().everyMinutes(5).create();
  Logger.log('Done. ingestEmails will now run every 5 minutes.');
  return 'ok';
}

function setupSecret() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('API_SECRET')) {
    Logger.log('A secret already exists. See Project Settings > Script Properties > API_SECRET, or run rotateSecret() to replace it.');
    return 'exists';
  }
  return rotateSecret();
}

/** Makes a new secret. Old secret stops working immediately: update the app and the Shortcut. */
function rotateSecret() {
  var secret = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, 40);
  PropertiesService.getScriptProperties().setProperty('API_SECRET', secret);
  Logger.log('New API secret (copy it now; it is also in Project Settings > Script Properties): ' + secret);
  return 'created';
}

/** Simple trigger: Google runs this automatically on every manual edit. */
function onEdit(e) {
  try {
    if (!e || !e.range) return;
    var sheet = e.range.getSheet();
    if (sheet.getName() !== TABS.tx) return;
    var first = Math.max(2, e.range.getRow());
    var last = Math.min(e.range.getRow() + e.range.getNumRows() - 1, first + 499);
    if (last < first) return;

    var lastCol = sheet.getLastColumn();
    var headers = sheet.getRange(1, 1, 1, lastCol).getValues()[0].map(function (h) { return String(h).trim(); });
    var c0 = e.range.getColumn() - 1;
    var edited = headers.slice(c0, c0 + e.range.getNumColumns());
    var byUser = edited.some(function (h) { return USER_EDITABLE_FIELDS.indexOf(h) !== -1; });

    var table = { name: TABS.tx, sheet: sheet, headers: headers, rows: [] };
    var values = sheet.getRange(first, 1, last - first + 1, lastCol).getValues();
    var now = nowSgtIso();
    values.forEach(function (raw, i) {
      var row = rowFromValues_(headers, raw, first + i);
      var patch = rowFixes_(row, now);
      if (row.id && byUser && row.user_edited !== true) {
        patch.user_edited = true;
        patch.updated_at = now;
      } else if (row.id && byUser) {
        patch.updated_at = now;
      }
      if (Object.keys(patch).length) writeCells(table, row, patch);
    });
  } catch (err) {
    console.error('onEdit failed: ' + err);
  }
}
