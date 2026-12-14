// Transactions: search, filters (month, category, source, type), grouped by day.
// Tap a row to edit; swipe left (or open it) to delete, with Undo.

import { state, splitIdx } from '../store.js';
import { filterTx, groupByDay, monthsPresent, isTransfer } from '../stats.js';
import { effectiveSgd } from '../money.js';
import { escapeHtml, money, monthLabel, dayLabel, SOURCE_LABELS } from '../format.js';
import { txRow, emptyState, bindTxList } from './components.js';
import { openEditor, deleteWithUndo } from './editor.js';
import { toCsv } from '../csv.js';

let filters = { q: '', month: '', category: '', source: '', direction: '', type: '' };

export function setFiltersFromHash(params) {
  filters = { q: '', month: '', category: '', source: '', direction: '', type: '' };
  for (const k of Object.keys(filters)) if (params.get(k)) filters[k] = params.get(k);
}

export function renderTransactions(view) {
  const months = monthsPresent(state.transactions);
  view.innerHTML = `
    <div class="filters">
      <input type="search" class="search" placeholder="Search payee, category, notes" value="${escapeHtml(filters.q)}" data-f="q" aria-label="Search">
      <div class="filter-row">
        <select data-f="month" aria-label="Month">
          <option value="">All months</option>
          ${months.map((m) => `<option value="${m}"${m === filters.month ? ' selected' : ''}>${monthLabel(m, false)}</option>`).join('')}
        </select>
        <select data-f="category" aria-label="Category">
          <option value="">All categories</option>
          <option value="__none__"${filters.category === '__none__' ? ' selected' : ''}>Needs categorising</option>
          ${state.categories.map((c) => `<option value="${escapeHtml(c.name)}"${c.name === filters.category ? ' selected' : ''}>${escapeHtml(c.name)}</option>`).join('')}
        </select>
        <select data-f="source" aria-label="Source">
          <option value="">All sources</option>
          ${Object.entries(SOURCE_LABELS).map(([k, v]) => `<option value="${k}"${k === filters.source ? ' selected' : ''}>${v}</option>`).join('')}
        </select>
        <select data-f="type" aria-label="Type">
          <option value="">All types</option>
          <option value="expense"${filters.type === 'expense' ? ' selected' : ''}>Expenses</option>
          <option value="income"${filters.type === 'income' ? ' selected' : ''}>Income</option>
          <option value="transfer"${filters.type === 'transfer' ? ' selected' : ''}>Transfers</option>
        </select>
      </div>
    </div>
    <div data-results></div>`;

  const results = view.querySelector('[data-results]');
  const draw = () => {
    const list = filterTx(state.transactions, filters);
    // Your share of split expenses; repayments count only for the part not linked.
    const idx = splitIdx();
    const money_ = list.filter((t) => !isTransfer(t) && !t.dup_of);
    const spent = money_.filter((t) => t.direction === 'out').reduce((s, t) => s + (effectiveSgd(t, idx) || 0), 0);
    const income = money_.filter((t) => t.direction === 'in').reduce((s, t) => s + (effectiveSgd(t, idx) || 0), 0);
    const active = Object.values(filters).some(Boolean);
    results.innerHTML = `
      <div class="results-bar">
        <span>${list.length} ${list.length === 1 ? 'item' : 'items'} · spent ${money(spent)} · received ${money(income)}</span>
        <span class="results-actions">
          ${active ? '<button type="button" class="link-btn" data-clear>Clear</button>' : ''}
          <button type="button" class="link-btn" data-export ${list.length ? '' : 'disabled'}>Export CSV</button>
        </span>
      </div>
      ${list.length ? groupByDay(list, idx).map((g) => `
        <section class="day">
          <h3 class="day-head"><span>${escapeHtml(dayLabel(g.date))}</span><span>${g.spent ? `-${money(g.spent)}` : ''}${g.income ? ` +${money(g.income)}` : ''}</span></h3>
          <ul class="tx-list">${g.items.map((t) => txRow(t)).join('')}</ul>
        </section>`).join('') : emptyState('No matches', active ? 'Try clearing the filters.' : 'Tap + to add your first transaction.')}`;

    results.querySelector('[data-clear]')?.addEventListener('click', () => { location.hash = '#tx'; });
    results.querySelector('[data-export]')?.addEventListener('click', () => downloadCsv(list, filters.month || 'all'));
  };
  draw();

  bindTxList(results, {
    onEdit: (id) => openEditor(state.transactions.find((t) => t.id === id)),
    onDelete: (id) => deleteWithUndo(state.transactions.find((t) => t.id === id)),
  });

  let debounce;
  view.querySelectorAll('[data-f]').forEach((input) => {
    input.addEventListener(input.tagName === 'INPUT' ? 'input' : 'change', () => {
      filters[input.dataset.f] = input.value;
      clearTimeout(debounce);
      debounce = setTimeout(draw, input.tagName === 'INPUT' ? 150 : 0);
    });
  });
}

export function downloadCsv(list, label) {
  const blob = new Blob([toCsv(list)], { type: 'text/csv;charset=utf-8' });
  const file = new File([blob], `transactions-${label}.csv`, { type: 'text/csv' });
  // On iPhone the share sheet lets you save to Files or send it; elsewhere it downloads.
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    navigator.share({ files: [file], title: 'Transactions' }).catch(() => {});
    return;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
