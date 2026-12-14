// Home: the chosen account, a review strip (Inbox), the monthly budget (compact liquid circle),
// this month's totals versus last month, spending per category, and recent transactions.

import { state, splitIdx } from '../store.js';
import { homeModel, needsCategory, pendingDuplicates } from '../stats.js';
import { escapeHtml, money, relativeTime, monthLabel } from '../format.js';
import { budgetModel, monthKeyAt } from '../budget.js';
import { needsLinking } from '../money.js';
import { budgetFigure, statusLine } from './figure.js';
import { openSetBudget } from './budget.js';
import { txRow, emptyState, bindTxList } from './components.js';
import { openEditor, deleteWithUndo } from './editor.js';
import { homeAccountCard, bindHomeAccountCard } from './accounts.js';

function meter(ratio, label) {
  const pct = Math.max(0, Math.min(1, ratio || 0)) * 100;
  return `<div class="meter" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}" aria-label="${escapeHtml(label)}">
    <span class="meter-fill meter-plain" style="width:${pct.toFixed(1)}%"></span></div>`;
}

function changeText(change) {
  if (change === null) return '<span class="delta">No spending yet last month to compare</span>';
  if (Math.abs(change) < 1) return '<span class="delta">Same as this point last month</span>';
  const up = change > 0;
  return `<span class="delta ${up ? 'delta-up' : 'delta-down'}"><span aria-hidden="true">${up ? '▲' : '▼'}</span> ${Math.abs(Math.round(change))}% ${up ? 'more' : 'less'} than this point last month</span>`;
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
  // Calendar months: the old allowance reset day is retired in favour of the one monthly budget.
  const m = homeModel(state.transactions, state.categories, { ...state.config, allowance_reset_day: 1 }, Date.now(), state.splitLinks);
  const idx = splitIdx();
  const b = budgetModel(state, monthKeyAt(Date.now()), Date.now(), idx);
  const todo = needsCategory(state.transactions).length;
  const dups = pendingDuplicates(state.transactions).length;
  const linking = needsLinking(state.transactions, idx).length;
  const review = todo + dups + linking;
  const recent = state.transactions.filter((t) => !t.deleted).slice(0, 8);
  const reviewParts = [todo && `${todo} to categorise`, dups && `${dups} possible duplicate${dups > 1 ? 's' : ''}`, linking && `${linking} to link`].filter(Boolean);

  const total = m.current.spent;
  const catRows = m.categories.filter((c) => c.spent > 0).map((c) => `
      <li>
        <button type="button" class="meter-row" data-cat="${escapeHtml(c.key)}">
          <span class="meter-name"><i class="dot" style="background:${escapeHtml(c.colour)}"></i>${escapeHtml(c.name)}</span>
          <span class="meter-fig">${money(c.spent)}</span>
          ${meter(total > 0 ? c.spent / total : 0, `${c.name} share of spending`)}
          <span class="meter-note">${total > 0 ? Math.round((c.spent / total) * 100) : 0}% of spending</span>
        </button>
      </li>`).join('');

  view.innerHTML = `
    ${homeAccountCard()}
    ${review ? `<a class="callout" href="#inbox"><span><strong>${review}</strong> to review: ${escapeHtml(reviewParts.join(', '))}</span><span aria-hidden="true">›</span></a>` : ''}
    ${budgetCard(b)}

    <section class="kpis" aria-label="This period">
      <div class="kpi"><span class="kpi-label">Spent</span><span class="kpi-num">${money(m.current.spent)}</span>${changeText(m.change)}</div>
      <div class="kpi"><span class="kpi-label">Received</span><span class="kpi-num">${money(m.current.income)}</span><span class="delta">Last month ${money(m.lastFull.income)}</span></div>
      <div class="kpi"><span class="kpi-label">Net</span><span class="kpi-num ${m.current.net < 0 ? 'neg' : 'pos'}">${money(m.current.net, 'SGD', { sign: true })}</span><span class="delta">Last month ${money(m.lastFull.net, 'SGD', { sign: true })}</span></div>
    </section>

    ${m.current.pendingFx ? `<p class="hint">${m.current.pendingFx} foreign-currency spend${m.current.pendingFx > 1 ? 's are' : ' is'} waiting for an exchange rate and not counted yet.</p>` : ''}

    <section class="card">
      <h2 class="card-title">Spending by category</h2>
      ${catRows ? `<ul class="meter-list">${catRows}</ul>` : emptyState('Nothing spent yet', 'Spending this period will show here by category.')}
    </section>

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
    location.hash = `#tx?category=${encodeURIComponent(cat)}&month=${m.period.start.slice(0, 7)}`;
  }));
  const list = view.querySelector('[data-list]');
  if (list) {
    bindTxList(list, {
      onEdit: (id) => openEditor(state.transactions.find((t) => t.id === id)),
      onDelete: (id) => deleteWithUndo(state.transactions.find((t) => t.id === id)),
    });
  }
}
