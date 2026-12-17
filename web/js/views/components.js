// Shared bits of markup.

import { escapeHtml, txMoney, timeLabel, sourceLabel, money, shortDate } from '../format.js';
import { catColour } from '../charts.js';
import { categoryByName, splitIdx } from '../store.js';
import { isTransfer } from '../stats.js';
import { transferLabel, isSplitExpense, isSplitRepayment, sgdValue, restCategory } from '../money.js';

/** A transfer between your own accounts: no category, no sign, shows where it went. */
function transferRow(t, showDate) {
  const cross = t.to_currency && t.to_currency !== t.currency && t.to_amount !== '' && t.to_amount !== undefined;
  return `
    <li class="tx tx-transfer" data-id="${escapeHtml(t.id)}">
      <button type="button" class="tx-delete" data-delete="${escapeHtml(t.id)}" aria-label="Delete transfer">Delete</button>
      <div class="tx-swipe">
        <button type="button" class="tx-main" data-edit="${escapeHtml(t.id)}">
          <i class="dot dot-lg dot-transfer" aria-hidden="true"></i>
          <span class="tx-text">
            <span class="tx-name">${escapeHtml(t.counterparty || 'Transfer')}</span>
            <span class="tx-sub">${escapeHtml(transferLabel(t))} · ${showDate ? `${shortDate(t.datetime)} ` : ''}${escapeHtml(timeLabel(t.datetime || '0000-00-00T00:00'))}</span>
            <span class="tx-badges"><span class="badge">Transfer</span>${t._pending ? '<span class="badge">Not synced</span>' : ''}${t.dup_of ? '<span class="badge badge-warn">Duplicate?</span>' : ''}</span>
          </span>
          <span class="tx-amt amt-transfer">${escapeHtml(money(Number(t.amount), t.currency || 'SGD'))}${cross ? `<span class="tx-sub2">${escapeHtml(money(Number(t.to_amount), t.to_currency))}</span>` : ''}</span>
        </button>
      </div>
    </li>`;
}

export function txRow(t, { showDate = false } = {}) {
  if (isTransfer(t)) return transferRow(t, showDate);
  const cat = categoryByName(t.category);
  const colour = cat ? catColour(cat) : 'var(--muted-dot)';
  const foreignSgd = t.currency && t.currency !== 'SGD'
    ? `<span class="tx-sub2">${t.amount_sgd !== '' && t.amount_sgd !== undefined ? money(t.direction === 'in' ? t.amount_sgd : -t.amount_sgd, 'SGD', { sign: true }) : 'SGD pending'}</span>`
    : '';
  // Split: an expense friends paid back shows your share big and the full amount small.
  const idx = splitIdx();
  const full = sgdValue(t);
  const back = isSplitExpense(t) ? idx.exp[t.id] || 0 : 0;
  const linked = isSplitRepayment(t) ? idx.rep[t.id] || 0 : 0;
  const share = back ? Math.max(0, Math.round((full - back) * 100) / 100) : null;
  const splitBar = back && full ? `<span class="split-bar" aria-hidden="true"><i style="width:${Math.min(100, Math.round((back / full) * 100))}%"></i></span>` : '';
  const badges = [
    back ? `<span class="badge badge-split">Split, ${escapeHtml(money(back))} back</span>` : '',
    isSplitRepayment(t) && full !== null ? (linked >= full - 0.004 ? '<span class="badge badge-split">Linked</span>'
      : restCategory(t) ? `<span class="badge badge-split">${linked ? 'Linked, rest ' : ''}${escapeHtml(restCategory(t))}</span>`
      : '<span class="badge badge-warn">Needs linking</span>') : '',
    t.exclude_from_budget === true ? '<span class="badge badge-excl">Not in budget</span>' : '',
    t._pending ? '<span class="badge">Not synced</span>' : '',
    t.dup_of ? '<span class="badge badge-warn">Duplicate?</span>' : '',
    !t.category && !t.dup_of ? '<span class="badge">No category</span>' : '',
  ].join('');
  return `
    <li class="tx" data-id="${escapeHtml(t.id)}">
      <button type="button" class="tx-delete" data-delete="${escapeHtml(t.id)}" aria-label="Delete ${escapeHtml(t.counterparty)}">Delete</button>
      <div class="tx-swipe">
        <button type="button" class="tx-main" data-edit="${escapeHtml(t.id)}">
          <i class="dot dot-lg" style="background:${escapeHtml(colour)}"></i>
          <span class="tx-text">
            <span class="tx-name">${escapeHtml(t.counterparty || '(no payee)')}</span>
            <span class="tx-sub">${escapeHtml(t.category || 'Needs categorising')} · ${escapeHtml(sourceLabel(t.source))} · ${showDate ? `${shortDate(t.datetime)} ` : ''}${escapeHtml(timeLabel(t.datetime || '0000-00-00T00:00'))}</span>
            ${badges ? `<span class="tx-badges">${badges}</span>` : ''}
            ${splitBar}
          </span>
          <span class="tx-amt ${t.direction === 'in' ? 'amt-in' : ''}">${share !== null
            ? `${escapeHtml(money(-share, 'SGD', { sign: true }))}<span class="tx-sub2">of ${escapeHtml(money(full))}</span>`
            : `${escapeHtml(txMoney(t))}${foreignSgd}`}</span>
        </button>
      </div>
    </li>`;
}

export function emptyState(title, text, actionHtml = '') {
  return `<div class="empty"><p class="empty-title">${escapeHtml(title)}</p><p>${escapeHtml(text)}</p>${actionHtml}</div>`;
}

/**
 * Swipe a row left to reveal Delete. Tapping the row edits it.
 * onEdit(id) and onDelete(id) are called by event delegation on the list.
 */
export function bindTxList(listEl, { onEdit, onDelete }) {
  let startX = 0;
  let startY = 0;
  let row = null;
  let dx = 0;
  let swiping = false;

  listEl.addEventListener('click', (e) => {
    const del = e.target.closest('[data-delete]');
    if (del) { onDelete(del.dataset.delete); return; }
    const edit = e.target.closest('[data-edit]');
    if (edit) {
      const swipe = edit.parentElement;
      if (swipe.classList.contains('open')) { swipe.classList.remove('open'); return; }
      onEdit(edit.dataset.edit);
    }
  });

  listEl.addEventListener('touchstart', (e) => {
    const r = e.target.closest('.tx-swipe');
    listEl.querySelectorAll('.tx-swipe.open').forEach((o) => { if (o !== r) o.classList.remove('open'); });
    if (!r) return;
    row = r;
    startX = e.touches[0].clientX;
    startY = e.touches[0].clientY;
    dx = 0;
    swiping = false;
  }, { passive: true });

  listEl.addEventListener('touchmove', (e) => {
    if (!row) return;
    const x = e.touches[0].clientX - startX;
    const y = e.touches[0].clientY - startY;
    if (!swiping && Math.abs(x) > 12 && Math.abs(x) > Math.abs(y) * 1.5) swiping = true;
    if (!swiping) return;
    dx = Math.min(0, Math.max(-110, x + (row.classList.contains('open') ? -88 : 0)));
    row.style.transform = `translateX(${dx}px)`;
  }, { passive: true });

  listEl.addEventListener('touchend', () => {
    if (!row) return;
    row.style.transform = '';
    if (swiping) row.classList.toggle('open', dx < -44);
    row = null;
  });
}
