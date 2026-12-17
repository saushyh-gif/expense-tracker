// Split linking sheet. From a repayment (money in, Split category): pick the expense(s) it pays
// back. From an expense: pick the repayment(s) that pay it back. Shares are worked out from the
// links (money.js), so linking changes your spending, never your balances.

import { state, linkSplit, unlinkSplit, splitIdx, updateTx } from '../store.js';
import { escapeHtml, money, shortDate, monthLabel, sgtNowParts } from '../format.js';
import { openSheet, toast, errorToast } from '../ui.js';
import { isSplitExpense, isSplitRepayment, unlinkedOf, unrepaidOf, sgdValue, restCategory } from '../money.js';
import { catColour } from '../charts.js';

const DAY = 86400e3;
const r2 = (n) => Math.round(n * 100) / 100;
const monthOf = (t) => String(t.datetime || '').slice(0, 7);
const thisMonth = () => { const p = sgtNowParts(); return `${p.y}-${String(p.m).padStart(2, '0')}`; };
const byId = (id) => state.transactions.find((t) => t.id === id);

/** Opens the sheet for a repayment or an expense, whichever `tx` is. */
export function openLinkSheet(tx) {
  if (isSplitRepayment(tx)) return openSheetFor(tx, 'repayment');
  if (isSplitExpense(tx)) return openSheetFor(tx, 'expense');
  return null;
}

function candidates(tx, mode, idx, q) {
  const at = Date.parse(tx.datetime);
  const needle = q.trim().toLowerCase();
  const live = state.transactions.filter((t) => !t.deleted && !t.dup_of && !t._pending && t.id !== tx.id);
  const list = mode === 'repayment'
    // Expenses from the 30 days before the repayment (and the day after, for a quick PayNow).
    ? live.filter((t) => isSplitExpense(t) && Date.parse(t.datetime) >= at - 30 * DAY && Date.parse(t.datetime) <= at + DAY && (unrepaidOf(t, idx) || 0) > 0.004)
    // Repayments with something left to link, from 7 days before the expense on.
    : live.filter((t) => isSplitRepayment(t) && Date.parse(t.datetime) >= at - 7 * DAY && (unlinkedOf(t, idx) || 0) > 0.004);
  return list
    .filter((t) => !needle || `${t.counterparty} ${t.category} ${t.amount}`.toLowerCase().includes(needle))
    .sort((a, b) => Math.abs(Date.parse(a.datetime) - at) - Math.abs(Date.parse(b.datetime) - at));
}

function openSheetFor(tx, mode) {
  const isRep = mode === 'repayment';
  let q = '';
  let openId = '';
  const { el, close } = openSheet({
    title: isRep ? 'Link repayment' : 'Repayments for this',
    body: '<div data-link></div>',
  });
  const root = el.querySelector('[data-link]');

  const draw = () => {
    const idx = splitIdx();
    const self = byId(tx.id) || tx;
    const total = sgdValue(self);
    const left = isRep ? unlinkedOf(self, idx) : unrepaidOf(self, idx);
    const linked = (isRep ? idx.byRepayment[self.id] : idx.byExpense[self.id]) || [];
    const list = candidates(self, mode, idx, q);
    root.innerHTML = `
      <div class="link-head">
        <p class="link-title">${escapeHtml(money(total))} ${isRep ? 'from' : 'at'} ${escapeHtml(self.counterparty || '(no payee)')}</p>
        <p class="link-left ${left > 0.004 ? '' : 'done'}">${left > 0.004
          ? `${escapeHtml(money(left))} ${isRep ? 'left to link' : 'not repaid yet'}`
          : (isRep ? 'All of it is linked.' : 'Fully repaid. Your share is S$0.00.')}</p>
      </div>
      ${isRep && left > 0.004 && (linked.length || restCategory(self)) ? `<div class="split-box"><p>${restCategory(self)
        ? `The rest, ${escapeHtml(money(left))}, counts as <strong>${escapeHtml(restCategory(self))}</strong> income.`
        : 'Sent a bit more than they owed? Keep the rest as income, so it stops waiting to be linked.'}</p>
        <button type="button" class="btn btn-sm" data-keep-rest>${restCategory(self) ? 'Change' : `Keep ${escapeHtml(money(left))} as income`}</button></div>` : ''}
      ${linked.length ? `
        <h3 class="section-title">Linked</h3>
        <ul class="link-list">${linked.map((l) => {
          const other = byId(isRep ? l.expense_id : l.repayment_id);
          return `<li class="link-row">
            <span class="link-main"><span class="link-name">${escapeHtml(other ? other.counterparty || '(no payee)' : 'Removed')}</span>
              <span class="link-sub">${other ? escapeHtml(shortDate(other.datetime)) : ''}</span></span>
            <span class="link-amt">${escapeHtml(money(l.amount_sgd))}</span>
            <button type="button" class="link-btn danger" data-unlink="${escapeHtml(l.id)}" aria-label="Unlink">Unlink</button>
          </li>`;
        }).join('')}</ul>` : ''}
      ${left > 0.004 ? `
        <h3 class="section-title">${isRep ? 'Which expense does it pay back?' : 'Which repayment pays for it?'}</h3>
        <input type="search" class="search" placeholder="${isRep ? 'Search expenses' : 'Search repayments'}" value="${escapeHtml(q)}" data-q aria-label="Search">
        ${list.length ? `<ul class="link-list">${list.map((t) => pickRow(t, isRep, idx, left)).join('')}</ul>`
          : `<p class="hint">${isRep
            ? 'No expenses from the 30 days before this repayment are waiting. Open the expense from Transactions to link it from there.'
            : 'No Split repayments are waiting. When a friend pays you back, give that PayNow the Split category, then link it here.'}</p>`}` : ''}
      <button type="button" class="btn btn-block" data-done>Done</button>`;

    root.querySelector('[data-done]').addEventListener('click', close);
    root.querySelector('[data-keep-rest]')?.addEventListener('click', () => { close(); openKeepRest(self); });
    const search = root.querySelector('[data-q]');
    if (search) search.addEventListener('input', () => { q = search.value; const pos = search.selectionStart; draw(); const s = root.querySelector('[data-q]'); s.focus(); s.setSelectionRange(pos, pos); });
    root.querySelectorAll('[data-pick]').forEach((b) => b.addEventListener('click', () => { openId = openId === b.dataset.pick ? '' : b.dataset.pick; draw(); }));
    root.querySelectorAll('[data-unlink]').forEach((b) => b.addEventListener('click', async () => {
      try {
        const undo = await unlinkSplit(b.dataset.unlink);
        draw();
        toast('Unlinked', { action: 'Undo', onAction: () => undo().then(draw).catch(errorToast) });
      } catch (e) { errorToast(e); }
    }));
    const form = root.querySelector('[data-amount-form]');
    if (form) {
      const input = form.querySelector('input');
      form.querySelectorAll('[data-fill]').forEach((b) => b.addEventListener('click', () => { input.value = b.dataset.fill; }));
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        const err = form.querySelector('[data-error]');
        const amount = r2(Number(String(input.value).replace(/[, ]/g, '')));
        const other = byId(openId);
        const max = Math.min(left, isRep ? unrepaidOf(other, idx) : unlinkedOf(other, idx));
        if (!(amount > 0)) { err.textContent = 'Enter an amount above 0.'; err.hidden = false; return; }
        if (amount > max + 0.004) { err.textContent = `At most ${money(max)} here.`; err.hidden = false; return; }
        try {
          await linkSplit(isRep ? self.id : other.id, isRep ? other.id : self.id, amount);
          const exp = isRep ? other : self;
          openId = '';
          q = '';
          draw();
          toast(monthOf(exp) !== thisMonth() ? `Linked. This lowers ${monthLabel(monthOf(exp))}'s spending.` : 'Linked');
        } catch (ex) { err.textContent = ex.message; err.hidden = false; }
      });
      input.focus();
    }
  };

  function pickRow(t, rep, idx, left) {
    const room = rep ? unrepaidOf(t, idx) : unlinkedOf(t, idx);
    const suggest = r2(Math.min(left, room));
    const open = openId === t.id;
    return `<li class="link-pick${open ? ' open' : ''}">
      <button type="button" class="link-row" data-pick="${escapeHtml(t.id)}">
        <span class="link-main"><span class="link-name">${escapeHtml(t.counterparty || '(no payee)')}</span>
          <span class="link-sub">${escapeHtml(t.category || 'No category')} · ${escapeHtml(shortDate(t.datetime))}</span></span>
        <span class="link-amt">${escapeHtml(money(sgdValue(t)))}${room < sgdValue(t) - 0.004 ? `<span class="link-sub">${escapeHtml(money(room))} ${rep ? 'not repaid' : 'left'}</span>` : ''}</span>
      </button>
      ${open ? `<form class="link-amount" data-amount-form novalidate>
        <label class="field"><span>Amount to link (S$)</span><input inputmode="decimal" autocomplete="off" value="${suggest.toFixed(2)}"></label>
        <div class="btn-row">
          ${rep && room <= left + 0.004 ? `<button type="button" class="btn btn-sm" data-fill="${room.toFixed(2)}">Covers all of it</button>` : ''}
          ${rep && room > 0 ? `<button type="button" class="btn btn-sm" data-fill="${r2(Math.min(sgdValue(t) / 2, room, left)).toFixed(2)}">Half</button>` : ''}
          <button type="submit" class="btn btn-primary btn-sm">Link</button>
        </div>
        <p class="form-error" data-error hidden></p>
      </form>` : ''}
    </li>`;
  }

  draw();
  return { close };
}

/**
 * "Keep the rest as income": the part of a Split repayment not linked to any expense counts as
 * income in the category you pick (for example Allowance), and leaves Needs linking. You can still
 * link it later; whatever stays unlinked keeps counting under that category.
 */
export function openKeepRest(tx) {
  const self = byId(tx.id) || tx;
  const left = unlinkedOf(self, splitIdx()) || 0;
  const current = restCategory(self);
  const cats = state.categories.filter((c) => c.type !== 'expense' && c.name !== 'Split');
  const { el, close } = openSheet({
    title: 'Keep the rest as income',
    body: `<p class="hint">${escapeHtml(money(left))} of the ${escapeHtml(money(sgdValue(self)))} from ${escapeHtml(self.counterparty || 'this repayment')} is not linked to an expense. Pick what it counts as. It still shows in cash flow as money in, and leaves Needs linking.</p>
      <div class="chips-tap">${cats.map((c) => `<button type="button" class="chip-btn${c.name === current ? ' chip-on' : ''}" data-rest="${escapeHtml(c.name)}"><i class="dot" style="background:${escapeHtml(catColour(c))}"></i>${escapeHtml(c.name)}</button>`).join('')}</div>
      ${current ? '<button type="button" class="btn btn-block" data-rest="">Do not keep it: back to Needs linking</button>' : ''}`,
  });
  el.querySelectorAll('[data-rest]').forEach((b) => b.addEventListener('click', async () => {
    const name = b.dataset.rest;
    try {
      await updateTx(self.id, { rest_category: name });
      close();
      toast(name ? `${money(left)} kept as ${name}` : 'Back in Needs linking', {
        action: 'Undo',
        onAction: () => updateTx(self.id, { rest_category: current }).catch(errorToast),
      });
    } catch (e) { errorToast(e); }
  }));
}
