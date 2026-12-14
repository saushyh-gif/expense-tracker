/**
 * Budget.js
 * One overall monthly budget. The Budgets tab keeps one row per month it was set or changed;
 * the budget for any month is the latest row for that month or an earlier one, so a change
 * applies from this month on and past months keep the budget they had. What is left is always
 * worked out from the transactions (web/js/budget.js), never stored.
 */

function readBudgets() {
  var t = tableIfExists_(TABS.budgets);
  if (!t) return [];
  return t.rows
    .filter(function (r) { return /^\d{4}-\d{2}$/.test(String(r.month)) && r.amount !== '' && isFinite(Number(r.amount)); })
    .map(function (r) { return { month: String(r.month), amount: Math.round(Number(r.amount) * 100) / 100 }; })
    .sort(function (a, b) { return a.month < b.month ? -1 : a.month > b.month ? 1 : 0; });
}

/**
 * Body: { amount } sets the budget from this month on (0 means no budget). Body.month (YYYY-MM)
 * may name a later month, never an earlier one: past months keep their budget.
 */
function apiSetBudget_(body) {
  var amount = Number(body.amount);
  if (body.amount === '' || body.amount === null || body.amount === undefined || !isFinite(amount) || amount < 0) fail_('Budget must be 0 or more');
  amount = Math.round(amount * 100) / 100;
  var current = nowSgtIso().slice(0, 7);
  var month = body.month ? String(body.month) : current;
  if (!/^\d{4}-\d{2}$/.test(month)) fail_('Month must look like 2026-12');
  if (month < current) fail_('Past months keep the budget they had');
  ensureTab_(TABS.budgets, BUDGET_HEADERS);
  var table = readTable(TABS.budgets);
  var row = findRow(table, 'month', month);
  if (row) writeCells(table, row, { amount: amount, updated_at: nowSgtIso() });
  else appendObject(table, { month: month, amount: amount, updated_at: nowSgtIso() });
  return { budgets: readBudgets() };
}
