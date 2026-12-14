// Budget: the one overall monthly budget. A big liquid circle drains as you spend; below it,
// what you spent, days left and what you can spend a day. Set the amount "from this month on";
// past months keep theirs. One-offs marked "Not in budget" are listed with a way back in.

import { state, setBudget, updateTx, splitIdx } from '../store.js';
import { budgetModel, monthKeyAt, addMonths, pastMonths } from '../budget.js';
import { escapeHtml, money, monthLabel } from '../format.js';
import { openSheet, toast, errorToast, withBusy } from '../ui.js';
import { txRow, bindTxList } from './components.js';
import { openEditor, deleteWithUndo } from './editor.js';
import { budgetFigure, statusLine } from './figure.js';

let viewMonth = '';

export function renderBudget(view) {
  const now = Date.now();
  const cur = monthKeyAt(now);
  if (!viewMonth || viewMonth > cur) viewMonth = cur;
  const idx = splitIdx();
  const b = budgetModel(state, viewMonth, now, idx);
  const past = pastMonths(state, now);
  const first = past.length ? past[past.length - 1] : cur;

  view.innerHTML = `
    <div class="monthnav">
      <button type="button" data-month="-1" aria-label="Previous month"${viewMonth <= first ? ' disabled' : ''}>‹</button>
      <b>${escapeHtml(monthLabel(viewMonth))}</b>
      <button type="button" data-month="1" aria-label="Next month"${viewMonth >= cur ? ' disabled' : ''}>›</button>
    </div>
    <section class="card">
      ${b.status === 'none' ? `
        <p class="empty-title">No budget set</p>
        <p class="hint">Set one amount for the whole month. The circle drains as you spend.</p>
        ${b.isPast ? '' : '<button type="button" class="btn btn-primary btn-block" data-set>Set a budget</button>'}` : `
        <div class="budget-big">${budgetFigure(b, 230, true)}<div class="budget-status">${statusLine(b)}</div></div>
        <div class="stats">
          <div class="stat"><span class="stat-label">Spent</span><b>${escapeHtml(money(b.spent))}</b></div>
          <div class="stat"><span class="stat-label">Budget</span><b>${escapeHtml(money(b.budget))}</b></div>
          ${b.isPast ? '' : `
          <div class="stat"><span class="stat-label">Days left</span><b>${b.daysLeft}</b></div>
          <div class="stat"><span class="stat-label">You can spend</span><b>${b.remaining > 0 ? `${escapeHtml(money(b.daily))} a day` : 'S$0.00'}</b></div>`}
        </div>
        ${b.isPast ? '<p class="hint">Past months keep the budget they had.</p>' : `<button type="button" class="btn btn-block" data-set>Change budget</button>`}`}
      ${b.pendingFx ? `<p class="hint">${b.pendingFx} foreign spend${b.pendingFx > 1 ? 's are' : ' is'} waiting for an exchange rate and not counted yet.</p>` : ''}
      <p class="hint">Counts your share of every expense this month, in SGD, from Spending and YouTrip, after friends' split repayments. Transfers, income and anything marked "Not in budget" are left out.</p>
    </section>

    ${b.excluded.length ? `
      <h2 class="section-title">Not in budget this month (${escapeHtml(money(b.excludedTotal))})</h2>
      <p class="hint pad">One-off spends you chose to leave out, like a flight or tuition, so they do not use up your monthly budget. They still count in your spending and cash flow.</p>
      <section class="card card-flush">
        <ul class="tx-list" data-list>${b.excluded.map((t) => `${txRow(t, { showDate: true })}<li class="excl-action"><button type="button" class="btn btn-sm" data-include="${escapeHtml(t.id)}">Count it in the budget</button></li>`).join('')}</ul>
      </section>` : ''}

    ${past.length ? `
      <h2 class="section-title">Past months</h2>
      <section class="card card-flush">
        <table class="simple budget-history">
          <thead><tr><th>Month</th><th class="r">Budget</th><th class="r">Spent</th><th class="r">Left</th></tr></thead>
          <tbody>${past.map((k) => {
            const m = budgetModel(state, k, now, idx);
            return `<tr data-goto="${k}"><td>${escapeHtml(monthLabel(k, false))}</td><td class="r">${m.budget ? escapeHtml(money(m.budget)) : '-'}</td><td class="r">${escapeHtml(money(m.spent))}</td><td class="r${m.remaining < 0 && m.budget ? ' warn-ink' : ''}">${m.budget ? escapeHtml(money(m.remaining)) : '-'}</td></tr>`;
          }).join('')}</tbody>
        </table>
      </section>` : ''}`;

  view.querySelectorAll('[data-month]').forEach((btn) => btn.addEventListener('click', () => {
    viewMonth = addMonths(viewMonth, Number(btn.dataset.month));
    renderBudget(view);
  }));
  view.querySelectorAll('[data-goto]').forEach((tr) => tr.addEventListener('click', () => { viewMonth = tr.dataset.goto; renderBudget(view); window.scrollTo(0, 0); }));
  view.querySelector('[data-set]')?.addEventListener('click', () => openSetBudget(b));
  view.querySelectorAll('[data-include]').forEach((btn) => btn.addEventListener('click', async () => {
    const t = state.transactions.find((x) => x.id === btn.dataset.include);
    try {
      await updateTx(t.id, { exclude_from_budget: false });
      toast(`${t.counterparty || 'It'} now counts in the budget`, {
        action: 'Undo',
        onAction: () => updateTx(t.id, { exclude_from_budget: true }).catch(errorToast),
      });
    } catch (e) { errorToast(e); }
  }));
  const list = view.querySelector('[data-list]');
  if (list) {
    bindTxList(list, {
      onEdit: (id) => openEditor(state.transactions.find((t) => t.id === id)),
      onDelete: (id) => deleteWithUndo(state.transactions.find((t) => t.id === id)),
    });
  }
}

export function openSetBudget(b) {
  const cur = monthKeyAt(Date.now());
  const { el, close } = openSheet({
    title: 'Monthly budget',
    body: `
      <form class="editor" novalidate>
        <p class="hint">Applies to ${escapeHtml(monthLabel(cur))} and every month after, until you change it. Earlier months keep the budget they had.</p>
        <label class="amount-field">
          <span class="amount-prefix">S$</span>
          <input name="amount" inputmode="decimal" autocomplete="off" placeholder="0.00" aria-label="Budget" value="${b && b.budget ? escapeHtml(b.budget) : ''}">
        </label>
        <p class="form-error" data-error hidden></p>
        <button type="submit" class="btn btn-primary btn-block btn-lg">Save budget</button>
      </form>`,
  });
  const form = el.querySelector('form');
  form.elements.amount.focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = form.querySelector('[data-error]');
    const amount = Number(String(form.elements.amount.value).replace(/[, ]/g, ''));
    if (form.elements.amount.value.trim() === '' || !(amount >= 0)) { err.textContent = 'Enter an amount, or 0 for no budget.'; err.hidden = false; return; }
    const before = b ? b.budget : 0;
    await withBusy(form.querySelector('[type="submit"]'), async () => {
      try {
        await setBudget(Math.round(amount * 100) / 100);
        close();
        toast(`Budget ${money(amount)} from ${monthLabel(cur, false)}`, {
          action: 'Undo',
          onAction: () => setBudget(before).catch(errorToast),
        });
      } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    });
  });
}
