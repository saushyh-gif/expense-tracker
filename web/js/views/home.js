// Home: the chosen account, a review strip (Inbox), the monthly budget (compact liquid circle),
// the spending donut with a period switch, this month's cash flow, and recent transactions.

import { state, splitIdx } from '../store.js';
import { needsCategory, pendingDuplicates } from '../stats.js';
import { escapeHtml, money, relativeTime, monthLabel, shortDate } from '../format.js';
import { budgetModel, monthKeyAt, addMonths } from '../budget.js';
import { categoryTotals, cashflow } from '../charts.js';
import { openSheet } from '../ui.js';
import { needsLinking } from '../money.js';
import { budgetFigure, statusLine, donut, donutLegend, flowBars, barLegend, flowTotals } from './figure.js';
import { openSetBudget } from './budget.js';
import { txRow, emptyState, bindTxList } from './components.js';
import { openEditor, deleteWithUndo } from './editor.js';
import { homeAccountCard, bindHomeAccountCard } from './accounts.js';

const PERIODS = [['this', 'This month'], ['last', 'Last month'], ['all', 'All time'], ['custom', 'Custom']];
const ui = { period: 'this', from: '', to: '' };

/** The donut's date range: { start, end, label, month } (month set when it is one calendar month). */
function periodRange(nowMs) {
  const cur = monthKeyAt(nowMs);
  if (ui.period === 'last') { const k = addMonths(cur, -1); return { start: `${k}-01`, end: `${k}-31`, label: monthLabel(k), month: k }; }
  if (ui.period === 'all') return { start: '', end: '', label: 'All time', month: '' };
  if (ui.period === 'custom' && ui.from && ui.to) return { start: ui.from, end: ui.to, label: `${shortDate(ui.from)} to ${shortDate(ui.to)}`, month: '' };
  return { start: `${cur}-01`, end: `${cur}-31`, label: monthLabel(cur), month: cur };
}

function openCustomRange(view) {
  const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  const { el, close } = openSheet({
    title: 'Custom dates',
    body: `<form class="editor" novalidate>
        <label class="field"><span>From</span><input type="date" name="from" value="${escapeHtml(ui.from || `${today.slice(0, 7)}-01`)}" max="${today}"></label>
        <label class="field"><span>To (inclusive)</span><input type="date" name="to" value="${escapeHtml(ui.to || today)}"></label>
        <p class="form-error" data-error hidden></p>
        <button type="submit" class="btn btn-primary btn-block btn-lg">Show spending</button></form>`,
  });
  el.querySelector('form').addEventListener('submit', (e) => {
    e.preventDefault();
    const f = e.target.elements;
    const err = e.target.querySelector('[data-error]');
    if (!f.from.value || !f.to.value || f.from.value > f.to.value) { err.textContent = 'Pick a start date on or before the end date.'; err.hidden = false; return; }
    Object.assign(ui, { period: 'custom', from: f.from.value, to: f.to.value });
    close();
    renderHome(view);
  });
}

/** The compact budget card: small liquid circle, what is left, status, a day's worth. */
function budgetCard(b) {
  if (b.status === 'none') {
    return `<section class="card">
      <div class="card-head"><h2 class="card-title">Budget · ${escapeHtml(monthLabel(b.month))}</h2></div>
      <p class="hint">No budget set yet. Set one amount for the month and watch it drain as you spend.</p>
      <button type="button" class="btn btn-primary" data-set-budget>Set a budget</button>
    </section>`;
  }
  return `<a class="card card-link budget-card" href="#budget">
    <div class="card-head"><h2 class="card-title">Budget · ${escapeHtml(monthLabel(b.month))}</h2><span class="card-more" aria-hidden="true">›</span></div>
    <div class="budget-compact">
      ${budgetFigure(b, 92, false)}
      <div>
        <p class="budget-left${b.status === 'over' ? ' neg' : ''}">${escapeHtml(money(b.status === 'over' ? -b.remaining : b.remaining))} <span>${b.status === 'over' ? 'over' : `left of ${escapeHtml(money(b.budget))}`}</span></p>
        <p class="budget-status">${statusLine(b)}</p>
        <p class="hint">${b.daysLeft} ${b.daysLeft === 1 ? 'day' : 'days'} left${b.remaining > 0 ? ` · about <strong>${escapeHtml(money(b.daily))}</strong> a day` : ''}</p>
      </div>
    </div>
  </a>`;
}

export function renderHome(view) {
  const now = Date.now();
  const idx = splitIdx();
  const pr = periodRange(now);
  const ct = categoryTotals(state, pr.start, pr.end, idx);
  const cf = cashflow(state, monthKeyAt(now), idx);
  const b = budgetModel(state, monthKeyAt(now), now, idx);
  const todo = needsCategory(state.transactions).length;
  const dups = pendingDuplicates(state.transactions).length;
  const linking = needsLinking(state.transactions, idx).length;
  const review = todo + dups + linking;
  const recent = state.transactions.filter((t) => !t.deleted).slice(0, 8);
  const reviewParts = [todo && `${todo} to categorise`, dups && `${dups} possible duplicate${dups > 1 ? 's' : ''}`, linking && `${linking} to link`].filter(Boolean);

  view.innerHTML = `
    ${homeAccountCard()}
    ${review ? `<a class="callout" href="#inbox"><span><strong>${review}</strong> to review: ${escapeHtml(reviewParts.join(', '))}</span><span aria-hidden="true">›</span></a>` : ''}
    ${budgetCard(b)}

    <section class="card">
      <div class="card-head flat"><h2 class="card-title">Spending by category</h2><span class="muted small">${escapeHtml(pr.label)}</span></div>
      <div class="pills" role="group" aria-label="Period">${PERIODS.map(([v, l]) => `<button type="button" class="pill" data-period="${v}" aria-pressed="${ui.period === v}">${l}</button>`).join('')}</div>
      ${ct.rows.length ? `<div class="donut-wrap">${donut(ct, state.categories, 190)}${donutLegend(ct, state.categories)}</div>
        <p class="hint">Your share after split repayments. Transfers and income are not included. Tap a category to see its transactions.</p>`
        : emptyState('Nothing spent', `No spending in ${pr.label === 'All time' ? 'any period yet' : pr.label}.`)}
      ${ct.pendingFx ? `<p class="hint">${ct.pendingFx} foreign spend${ct.pendingFx > 1 ? 's are' : ' is'} waiting for an exchange rate and not counted yet.</p>` : ''}
    </section>

    <a class="card card-link flow-card" href="#cashflow">
      <div class="card-head flat"><h2 class="card-title">Cash flow · ${escapeHtml(monthLabel(cf.month))}</h2><span class="card-more" aria-hidden="true">›</span></div>
      ${flowTotals(cf)}${flowBars(cf.weeks, { mini: true })}${barLegend()}
    </a>

    <section class="card card-flush">
      <div class="card-head"><h2 class="card-title">Recent</h2><a href="#tx" class="link-btn">See all</a></div>
      ${recent.length ? `<ul class="tx-list" data-list>${recent.map((t) => txRow(t, { showDate: true })).join('')}</ul>`
        : emptyState('No transactions yet', 'Tap + to add one, or wait for your next DBS alert email.')}
    </section>

    <p class="footnote">Emails last checked ${escapeHtml(relativeTime(state.config.last_ingest_at))}.</p>`;

  bindHomeAccountCard(view);
  view.querySelector('[data-set-budget]')?.addEventListener('click', () => openSetBudget(b));
  view.querySelectorAll('[data-cat]').forEach((b) => b.addEventListener('click', () => {
    const cat = b.dataset.cat === '' ? '__none__' : b.dataset.cat;
    location.hash = `#tx?category=${encodeURIComponent(cat)}${pr.month ? `&month=${pr.month}` : ''}`;
  }));
  view.querySelectorAll('[data-period]').forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.period === 'custom') { openCustomRange(view); return; }
    ui.period = b.dataset.period;
    renderHome(view);
  }));
  const list = view.querySelector('[data-list]');
  if (list) {
    bindTxList(list, {
      onEdit: (id) => openEditor(state.transactions.find((t) => t.id === id)),
      onDelete: (id) => deleteWithUndo(state.transactions.find((t) => t.id === id)),
    });
  }
}
