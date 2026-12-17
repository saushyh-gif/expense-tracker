// Add / edit sheet. Built for speed: amount is focused first, the payee field suggests
// past payees and pre-picks their category, and Save closes the sheet straight away.

import { state, addTx, updateTx, deleteTx, splitIdx, LINKED_ERROR } from '../store.js';
import { catColour } from '../charts.js';
import { payeeSuggestions, typeOf } from '../stats.js';
import { walletKey, txAccount, txWallet, isSplitExpense, isSplitRepayment, unlinkedOf, effectiveSgd, sgdValue, restCategory } from '../money.js';
import { openLinkSheet, openKeepRest } from './link.js';

/** The split box on an existing expense or Split repayment: what is linked, and a button. */
function splitBox(t) {
  const idx = splitIdx();
  if (isSplitRepayment(t)) {
    const left = unlinkedOf(t, idx);
    if (left === null) return '';
    const linked = idx.rep[t.id] || 0;
    const rest = restCategory(t);
    const text = left <= 0.004 ? 'All linked: it lowers what you spent instead of counting as income.'
      : rest ? `The rest, ${escapeHtml(money(left))}, counts as <strong>${escapeHtml(rest)}</strong> income.`
      : `${escapeHtml(money(left))} not linked yet, so it counts as income.`;
    return `<div class="split-box"><p>${linked ? `${escapeHtml(money(linked))} linked to expenses. ` : ''}${text}</p>
      <div class="btn-row">
        <button type="button" class="btn btn-sm" data-link-open>${left > 0.004 && !rest ? 'Link to what it pays back' : 'See links'}</button>
        ${left > 0.004 ? `<button type="button" class="btn btn-sm" data-keep-rest>${rest ? 'Change' : `Keep ${escapeHtml(money(left))} as income`}</button>` : ''}
      </div></div>`;
  }
  if (isSplitExpense(t) && sgdValue(t) !== null) {
    const back = idx.exp[t.id] || 0;
    return `<div class="split-box"><p>${back ? `Friends paid back ${escapeHtml(money(back))}. Your share: <strong>${escapeHtml(money(effectiveSgd(t, idx)))}</strong>.` : 'Paid for friends too? Link their repayments so only your share counts.'}</p>
      <button type="button" class="btn btn-sm" data-link-open>${back ? 'Repayments' : 'Add repayment'}</button></div>`;
  }
  return '';
}
import { escapeHtml, sgtLocalInputValue, localInputToIso, sourceLabel, money } from '../format.js';
import { openSheet, toast, errorToast, confirmSheet, withBusy } from '../ui.js';

const normalise = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').replace(/\b(PTE|LTD|SG|SINGAPORE|THE)\b/g, ' ').replace(/\s+/g, ' ').trim();

function predictCategory(payee, suggestions) {
  const key = payee.trim().toLowerCase();
  if (!key) return '';
  const hit = suggestions.find((s) => s.name.toLowerCase() === key && s.category);
  if (hit) return hit.category;
  const n = normalise(payee);
  const rule = state.rules.find((r) => !r.pattern.startsWith('/') && normalise(r.pattern) && n.includes(normalise(r.pattern)));
  return rule ? rule.category : '';
}

function chipList(direction, selected) {
  const cats = state.categories.filter((c) => c.name === selected || c.type === 'both' || (direction === 'in' ? c.type === 'income' : c.type === 'expense'));
  return cats.map((c) => `
    <label class="chip">
      <input type="radio" name="category" value="${escapeHtml(c.name)}"${c.name === selected ? ' checked' : ''}>
      <span><i class="dot" style="background:${escapeHtml(catColour(c))}"></i>${escapeHtml(c.name)}</span>
    </label>`).join('') + `
    <label class="chip chip-muted">
      <input type="radio" name="category" value=""${!selected ? ' checked' : ''}>
      <span>Decide later</span>
    </label>`;
}

/** Wallets money can come from or go to. Savings only for transfers (it is not tracked). */
function walletOptions({ withSavings = false } = {}) {
  const list = (state.accounts || []).filter((a) => a.tracked !== false && a.account !== 'Savings').map((a) => walletKey(a.account, a.currency));
  if (!list.includes('Spending|SGD')) list.unshift('Spending|SGD');
  if (withSavings) list.push('Savings|SGD');
  return list;
}
const walletName = (key) => { const [a, c] = key.split('|'); return a === 'YouTrip' ? `YouTrip ${c}` : a; };
const optionsHtml = (keys, selected) => keys.map((k) => `<option value="${escapeHtml(k)}"${k === selected ? ' selected' : ''}>${escapeHtml(walletName(k))}</option>`).join('');
const withKey = (list, k) => (list.includes(k) ? list : [...list, k]);
const keyCur = (k) => k.split('|')[1];

/** Opens the editor. Pass a transaction to edit it; nothing to add a new one. */
export function openEditor(tx = null, preset = {}) {
  const isNew = !tx;
  const t = tx || { direction: 'out', currency: 'SGD', category: '', counterparty: '', notes: '', ...preset };
  const suggestions = payeeSuggestions(state.transactions);
  const foreign = t.currency && t.currency !== 'SGD';
  const type0 = preset.type || typeOf(t);
  const fromKey = walletKey(txAccount(t), txWallet(t));
  const toKey = t.to_account ? walletKey(t.to_account, t.to_currency || t.currency) : (fromKey === 'Spending|SGD' ? 'Savings|SGD' : 'Spending|SGD');
  const wallets = withKey(walletOptions(), fromKey);
  const ends = walletOptions({ withSavings: true });
  const hasToAmount = t.to_amount !== '' && t.to_amount !== undefined && t.to_amount !== null;

  const { el, close } = openSheet({
    title: isNew ? 'Add transaction' : 'Edit transaction',
    body: `
      <form class="editor" novalidate>
        <div class="seg seg-3" role="radiogroup" aria-label="Type">
          <label><input type="radio" name="type" value="expense"${type0 === 'expense' ? ' checked' : ''}><span>Expense</span></label>
          <label><input type="radio" name="type" value="income"${type0 === 'income' ? ' checked' : ''}><span>Income</span></label>
          <label><input type="radio" name="type" value="transfer"${type0 === 'transfer' ? ' checked' : ''}><span>Transfer</span></label>
        </div>
        <label class="amount-field">
          <span class="amount-prefix" data-prefix>${foreign ? escapeHtml(t.currency) : 'S$'}</span>
          <input name="amount" inputmode="decimal" autocomplete="off" placeholder="0.00" aria-label="Amount" value="${t.amount ? escapeHtml(t.amount) : ''}">
        </label>
        <div class="row2" data-show="transfer">
          <label class="field"><span>From</span><select name="from">${optionsHtml(withKey(ends, fromKey), fromKey)}</select></label>
          <label class="field"><span>To</span><select name="to">${optionsHtml(withKey(ends, toKey), toKey)}</select></label>
        </div>
        <label class="field" data-to-amount hidden>
          <span data-to-amount-label>Amount that arrived</span>
          <input name="to_amount" inputmode="decimal" autocomplete="off" placeholder="0.00" value="${hasToAmount ? escapeHtml(t.to_amount) : ''}">
        </label>
        <label class="field" data-show="expense income" data-wallet-field>
          <span data-wallet-label>Paid from</span>
          <select name="wallet">${optionsHtml(wallets, fromKey)}</select>
        </label>
        <label class="field">
          <span data-payee-label>Payee or description</span>
          <input name="counterparty" list="payee-list" autocomplete="off" autocapitalize="words" placeholder="e.g. Chicken rice" value="${escapeHtml(t.counterparty)}">
          <datalist id="payee-list">${suggestions.slice(0, 60).map((s) => `<option value="${escapeHtml(s.name)}">`).join('')}</datalist>
        </label>
        <fieldset class="field" data-show="expense income">
          <legend>Category</legend>
          <div class="chips" data-chips>${chipList(type0 === 'income' ? 'in' : 'out', t.category)}</div>
        </fieldset>
        <label class="toggle-row" data-show="expense">
          <span class="grow"><b>Leave out of budget</b><br><span class="hint-inline">For one-offs like a flight or tuition. Still counts in spending and cash flow.</span></span>
          <input type="checkbox" class="switch" name="exclude"${t.exclude_from_budget === true ? ' checked' : ''}>
        </label>
        <label class="check">
          <input type="checkbox" name="remember">
          <span data-remember-label>Always use this category for this payee</span>
        </label>
        <label class="field">
          <span>Date and time</span>
          <input type="datetime-local" name="datetime" value="${escapeHtml(sgtLocalInputValue(t.datetime))}">
        </label>
        <details class="more"${foreign || t.notes ? ' open' : ''}>
          <summary>More: currency and notes</summary>
          <div class="row2">
            <label class="field">
              <span>Currency</span>
              <input name="currency" maxlength="3" autocapitalize="characters" value="${escapeHtml(t.currency || 'SGD')}">
            </label>
            <label class="field" data-sgd ${foreign ? '' : 'hidden'}>
              <span>Amount in SGD</span>
              <input name="amount_sgd" inputmode="decimal" placeholder="auto" value="${foreign && t.amount_sgd !== '' && t.amount_sgd !== undefined ? escapeHtml(t.amount_sgd) : ''}">
            </label>
          </div>
          <label class="field">
            <span>Notes</span>
            <textarea name="notes" rows="2">${escapeHtml(t.notes || '')}</textarea>
          </label>
        </details>
        ${!isNew ? `<p class="meta">${escapeHtml(sourceLabel(t.source))}${t.ref ? ` · Ref ${escapeHtml(t.ref)}` : ''}${t.user_edited ? ' · Edited by you' : ''}${t.dup_of ? ' · Possible duplicate' : ''}</p>` : ''}
        ${!isNew ? splitBox(t) : ''}
        <p class="form-error" data-error hidden></p>
        <button type="submit" class="btn btn-primary btn-block btn-lg">${isNew ? 'Save' : 'Save changes'}</button>
        ${!isNew ? '<button type="button" class="btn btn-danger-ghost btn-block" data-delete>Delete</button>' : ''}
      </form>`,
  });

  const form = el.querySelector('form');
  const f = form.elements;
  const errorEl = form.querySelector('[data-error]');
  let categoryTouched = !isNew;
  let currencyTouched = !isNew && String(t.currency || 'SGD').toUpperCase() !== txWallet(t);
  const curType = () => f.type.value;

  const showCurrency = (cur) => {
    form.querySelector('[data-prefix]').textContent = !cur || cur === 'SGD' ? 'S$' : cur;
    form.querySelector('[data-sgd]').hidden = !cur || cur === 'SGD';
  };
  const setCurrency = (cur) => { f.currency.value = cur; showCurrency(cur); };

  // Shows the parts that fit the type and keeps the labels in step.
  const sync = () => {
    const type = curType();
    const transfer = type === 'transfer';
    form.querySelectorAll('[data-show]').forEach((n) => { n.hidden = !n.dataset.show.split(' ').includes(type); });
    // One wallet only (just Spending): no need to ask where the money came from.
    if (wallets.length < 2) form.querySelector('[data-wallet-field]').hidden = true;
    if (transfer) setCurrency(keyCur(f.from.value));
    else if (!currencyTouched) setCurrency(keyCur(f.wallet.value));
    const toCur = keyCur(f.to.value);
    form.querySelector('[data-to-amount]').hidden = !(transfer && toCur !== keyCur(f.from.value));
    form.querySelector('[data-to-amount-label]').textContent = `Amount that arrived (${toCur})`;
    form.querySelector('[data-wallet-label]').textContent = type === 'income' ? 'Paid into' : 'Paid from';
    form.querySelector('[data-payee-label]').textContent = transfer ? 'Description (optional)' : 'Payee or description';
    f.counterparty.placeholder = transfer ? 'e.g. Top up for Tokyo' : 'e.g. Chicken rice';
    form.querySelector('[data-remember-label]').textContent = transfer ? 'Always treat this payee as a transfer' : 'Always use this category for this payee';
    f.currency.readOnly = transfer;
  };
  sync();

  // Focus inside the tap that opened the sheet, so iOS shows the keyboard.
  if (isNew) f.amount.focus();

  form.addEventListener('change', (e) => {
    if (e.target.name === 'type' && e.target.value !== 'transfer') {
      form.querySelector('[data-chips]').innerHTML = chipList(e.target.value === 'income' ? 'in' : 'out', f.category.value);
    }
    if (e.target.name === 'category') categoryTouched = true;
    if (['type', 'from', 'to', 'wallet'].includes(e.target.name)) sync();
  });

  f.counterparty.addEventListener('input', () => {
    if (categoryTouched || curType() === 'transfer') return;
    const guess = predictCategory(f.counterparty.value, suggestions);
    const radio = [...form.querySelectorAll('input[name="category"]')].find((r) => r.value === guess);
    if (guess && radio) radio.checked = true;
    else if (guess) form.querySelector('[data-chips]').innerHTML = chipList(curType() === 'income' ? 'in' : 'out', guess);
  });

  f.currency.addEventListener('input', () => {
    currencyTouched = true;
    showCurrency(f.currency.value.trim().toUpperCase());
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const type = curType();
    const value = Number(String(f.amount.value).replace(/[, ]/g, ''));
    const currency = (f.currency.value.trim() || 'SGD').toUpperCase();
    const showError = (m) => { errorEl.textContent = m; errorEl.hidden = false; };
    if (!(value > 0)) return showError('Enter an amount above 0.');
    if (!/^[A-Z]{3}$/.test(currency)) return showError('Currency must be 3 letters, like SGD or JPY.');
    const category = type === 'transfer' ? '' : f.category.value;
    const remember = f.remember.checked;
    if (remember && !f.counterparty.value.trim()) return showError('Type a payee to remember.');
    if (remember && type !== 'transfer' && !category) return showError('Pick a payee and a category to remember them together.');
    const data = {
      amount: Math.round(value * 100) / 100,
      type,
      counterparty: f.counterparty.value.trim(),
      category,
      datetime: localInputToIso(f.datetime.value) || localInputToIso(sgtLocalInputValue()),
      currency,
      notes: f.notes.value.trim(),
    };
    if (type === 'transfer') {
      const [fromAcc, fromCur] = f.from.value.split('|');
      const [toAcc, toCur] = f.to.value.split('|');
      if (f.from.value === f.to.value) return showError('Pick two different accounts.');
      if (remember && fromAcc !== 'Spending' && toAcc !== 'Spending') return showError('Payee rules only work for transfers in or out of Spending.');
      let toAmount = data.amount;
      if (toCur !== fromCur) {
        toAmount = Number(String(f.to_amount.value).replace(/[, ]/g, ''));
        if (!(toAmount > 0)) return showError(`Enter the amount that arrived in ${toCur}.`);
      }
      Object.assign(data, {
        account: fromAcc,
        wallet_currency: fromCur,
        to_account: toAcc,
        to_currency: toCur,
        to_amount: Math.round(toAmount * 100) / 100,
        direction: toAcc === 'Spending' && fromAcc !== 'Spending' ? 'in' : 'out',
      });
    } else {
      const [acc, wcur] = f.wallet.value.split('|');
      Object.assign(data, { account: acc, wallet_currency: wcur, to_account: '', to_currency: '', to_amount: '', direction: type === 'income' ? 'in' : 'out' });
    }
    if (currency !== 'SGD' && f.amount_sgd.value.trim()) data.amount_sgd = Number(f.amount_sgd.value);
    data.exclude_from_budget = type === 'expense' && f.exclude.checked;

    if (isNew) {
      close();
      const res = await addTx(data, { rememberCategory: remember });
      toast(res.queued ? 'Saved on this phone. It will sync when you are online.' : `Saved ${money(data.amount, currency)}`);
      // A friend's repayment: go straight to what it pays back (the sheet can be skipped).
      if (res.tx && isSplitRepayment(res.tx)) openLinkSheet(res.tx);
      return;
    }
    const before = { ...t, type: typeOf(t), account: txAccount(t), wallet_currency: txWallet(t), exclude_from_budget: t.exclude_from_budget === true };
    const patch = {};
    for (const k of Object.keys(data)) if (String(data[k] ?? '') !== String(before[k] ?? '')) patch[k] = data[k];
    if (!Object.keys(patch).length && !remember) { close(); return; }
    await withBusy(form.querySelector('[type="submit"]'), async () => {
      try {
        let res;
        try {
          res = await updateTx(t.id, patch, { rememberCategory: remember });
        } catch (err) {
          if (!String(err.message).startsWith(LINKED_ERROR)) throw err;
          // The edit no longer fits its split links: ask, then trim the newest links.
          const ok = await confirmSheet({ title: 'Change split links?', message: `${err.message} Save anyway and trim or remove the links that no longer fit?`, confirmLabel: 'Save and trim links' });
          if (!ok) return;
          res = await updateTx(t.id, patch, { rememberCategory: remember, trimLinks: true });
        }
        close();
        const trimmed = res && res.removedLinks ? res.removedLinks.length : 0;
        toast(trimmed ? `Saved. ${trimmed} split link${trimmed > 1 ? 's' : ''} changed.` : patch.type === 'transfer' ? 'Marked as a transfer' : 'Saved');
        const saved = (res && res.tx) || state.transactions.find((x) => x.id === t.id);
        if (patch.category === 'Split' && saved && isSplitRepayment(saved) && (unlinkedOf(saved, splitIdx()) || 0) > 0) openLinkSheet(saved);
      } catch (err) {
        showError(err.message);
      }
    });
  });

  const linkBtn = form.querySelector('[data-link-open]');
  if (linkBtn) linkBtn.addEventListener('click', () => { close(); openLinkSheet(t); });
  el.querySelector('[data-keep-rest]')?.addEventListener('click', () => { close(); openKeepRest(t); });

  const del = form.querySelector('[data-delete]');
  if (del) {
    del.addEventListener('click', async () => {
      close();
      await deleteWithUndo(t);
    });
  }
}

export async function deleteWithUndo(t) {
  try {
    const { undo } = await deleteTx(t.id);
    toast(`Deleted ${t.counterparty || 'transaction'}`, {
      action: 'Undo',
      onAction: () => undo().then(() => toast('Restored')).catch(errorToast),
    });
  } catch (e) {
    errorToast(e);
  }
}

export { confirmSheet };
