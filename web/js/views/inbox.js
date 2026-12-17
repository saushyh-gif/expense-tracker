// Inbox: possible duplicates to confirm, and transactions that need a category (one tap each).

import { state, updateTx, resolveDuplicate, splitIdx } from '../store.js';
import { catColour } from '../charts.js';
import { needsCategory, pendingDuplicates } from '../stats.js';
import { escapeHtml, txMoney, shortDate, timeLabel, sourceLabel, money } from '../format.js';
import { emptyState } from './components.js';
import { toast, errorToast } from '../ui.js';
import { openEditor } from './editor.js';
import { transferPatch, needsLinking, unlinkedOf } from '../money.js';
import { openLinkSheet, openKeepRest } from './link.js';

/** Your own accounts a Spending row can be a transfer to (money out) or from (money in). */
const transferTargets = () => ['Savings', ...((state.accounts || []).some((a) => a.account === 'YouTrip' && a.tracked !== false) ? ['YouTrip'] : [])];

function miniRow(t, label) {
  if (!t) return '<p class="hint">The other entry was removed.</p>';
  return `<div class="mini">
    <span class="mini-label">${escapeHtml(label)}</span>
    <span class="mini-name">${escapeHtml(t.counterparty || '(no payee)')}</span>
    <span class="mini-sub">${escapeHtml(sourceLabel(t.source))} · ${escapeHtml(shortDate(t.datetime))} ${escapeHtml(timeLabel(t.datetime))}</span>
    <span class="mini-amt">${escapeHtml(txMoney(t))}</span>
  </div>`;
}

export function renderInbox(view) {
  const dups = pendingDuplicates(state.transactions);
  const todo = needsCategory(state.transactions);
  const idx = splitIdx();
  const toLink = needsLinking(state.transactions, idx);
  const linkHtml = toLink.map((t) => `
    <article class="card inbox-card">
      <button type="button" class="inbox-head" data-link="${escapeHtml(t.id)}">
        <span>
          <span class="mini-name">${escapeHtml(t.counterparty || '(no payee)')}</span>
          <span class="mini-sub">${escapeHtml(shortDate(t.datetime))} · ${escapeHtml(money(unlinkedOf(t, idx)))} not linked yet</span>
        </span>
        <span class="mini-amt amt-in">${escapeHtml(txMoney(t))}</span>
      </button>
      <div class="btn-row">
        <button type="button" class="btn btn-primary" data-link="${escapeHtml(t.id)}">Link to what it pays back</button>
        ${(idx.rep[t.id] || 0) > 0 ? `<button type="button" class="btn" data-keep-rest="${escapeHtml(t.id)}">Keep the rest as income</button>` : ''}
      </div>
    </article>`).join('');
  const byId = Object.fromEntries(state.transactions.map((t) => [t.id, t]));

  const dupHtml = dups.map((t) => `
    <article class="card inbox-card" data-dup="${escapeHtml(t.id)}">
      <p class="eyebrow"><span aria-hidden="true">⚠️</span> Possible duplicate: same amount, a few minutes apart</p>
      ${miniRow(byId[t.dup_of], 'First')}
      ${miniRow(t, 'New')}
      <div class="btn-stack">
        <button type="button" class="btn btn-primary" data-keep="other">Same purchase, keep the first</button>
        <button type="button" class="btn btn-ghost" data-keep="this">Same purchase, keep the new one</button>
        <button type="button" class="btn btn-ghost" data-keep="both">Both are real</button>
      </div>
    </article>`).join('');

  const todoHtml = todo.map((t) => {
    const cats = state.categories.filter((c) => c.type === 'both' || (t.direction === 'in' ? c.type === 'income' : c.type === 'expense'));
    return `
    <article class="card inbox-card" data-todo="${escapeHtml(t.id)}">
      <button type="button" class="inbox-head" data-open="${escapeHtml(t.id)}">
        <span>
          <span class="mini-name">${escapeHtml(t.counterparty || '(no payee)')}</span>
          <span class="mini-sub">${escapeHtml(sourceLabel(t.source))} · ${escapeHtml(shortDate(t.datetime))} ${escapeHtml(timeLabel(t.datetime))}</span>
        </span>
        <span class="mini-amt ${t.direction === 'in' ? 'amt-in' : ''}">${escapeHtml(txMoney(t))}</span>
      </button>
      <div class="chips chips-tap">
        ${cats.map((c) => `<button type="button" class="chip-btn" data-cat="${escapeHtml(c.name)}"><i class="dot" style="background:${escapeHtml(catColour(c))}"></i>${escapeHtml(c.name)}</button>`).join('')}
        ${(t.account || 'Spending') === 'Spending' ? transferTargets().map((a) => `<button type="button" class="chip-btn chip-transfer" data-transfer="${a}">${t.direction === 'in' ? 'From' : 'To'} ${a}</button>`).join('') : ''}
      </div>
      ${t.counterparty ? `<label class="check check-sm"><input type="checkbox" data-remember> <span>Always use this for ${escapeHtml(t.counterparty)}</span></label>` : ''}
    </article>`;
  }).join('');

  view.innerHTML = `
    ${dups.length ? `<h2 class="section-title">Possible duplicates (${dups.length})</h2>${dupHtml}` : ''}
    ${todo.length ? `<h2 class="section-title">Needs a category (${todo.length})</h2>${todoHtml}` : ''}
    ${toLink.length ? `<h2 class="section-title">Needs linking (${toLink.length})</h2><p class="hint">Split repayments from friends. Link each to the meal or purchase it pays back, so only your share counts.</p>${linkHtml}` : ''}
    ${!dups.length && !todo.length && !toLink.length ? emptyState('All caught up', 'New transactions without a category, possible duplicates, and repayments to link will appear here.') : ''}`;

  view.querySelectorAll('[data-link]').forEach((b) => b.addEventListener('click', () => {
    const t = state.transactions.find((x) => x.id === b.dataset.link);
    if (t) openLinkSheet(t);
  }));
  view.querySelectorAll('[data-keep-rest]').forEach((b) => b.addEventListener('click', () => {
    const t = state.transactions.find((x) => x.id === b.dataset.keepRest);
    if (t) openKeepRest(t);
  }));

  view.querySelectorAll('[data-dup]').forEach((card) => {
    card.querySelectorAll('[data-keep]').forEach((b) => b.addEventListener('click', async () => {
      card.classList.add('leaving');
      try {
        await resolveDuplicate(card.dataset.dup, b.dataset.keep);
        toast(b.dataset.keep === 'both' ? 'Kept both' : 'Merged');
      } catch (e) {
        card.classList.remove('leaving');
        errorToast(e);
      }
    }));
  });

  view.querySelectorAll('[data-todo]').forEach((card) => {
    const id = card.dataset.todo;
    card.querySelector('[data-open]').addEventListener('click', () => openEditor(state.transactions.find((t) => t.id === id)));
    card.querySelectorAll('[data-cat]').forEach((b) => b.addEventListener('click', async () => {
      const remember = card.querySelector('[data-remember]')?.checked || false;
      card.classList.add('leaving');
      try {
        const res = await updateTx(id, { category: b.dataset.cat }, { rememberCategory: remember });
        const extra = res && res.rule && res.rule.applied ? ` and ${res.rule.applied} more` : '';
        toast(`${b.dataset.cat}${extra}${remember ? ', rule saved' : ''}`);
        // A friend's repayment: go straight to linking it.
        const saved = state.transactions.find((x) => x.id === id);
        if (b.dataset.cat === 'Split' && saved) openLinkSheet(saved);
      } catch (e) {
        card.classList.remove('leaving');
        errorToast(e);
      }
    }));
    card.querySelectorAll('[data-transfer]').forEach((b) => b.addEventListener('click', async () => {
      const t = state.transactions.find((x) => x.id === id);
      if (!t) return;
      const remember = card.querySelector('[data-remember]')?.checked || false;
      card.classList.add('leaving');
      try {
        const res = await updateTx(id, transferPatch(t, b.dataset.transfer), { rememberCategory: remember });
        const extra = res && res.rule && res.rule.applied ? ` and ${res.rule.applied} more` : '';
        toast(`Transfer ${t.direction === 'in' ? 'from' : 'to'} ${b.dataset.transfer}${extra}${remember ? ', rule saved' : ''}`);
      } catch (e) {
        card.classList.remove('leaving');
        errorToast(e);
      }
    }));
  });
}
