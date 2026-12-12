// Add / edit sheet. Built for speed: amount is focused first, the payee field suggests
// past payees and pre-picks their category, and Save closes the sheet straight away.

import { state, addTx, updateTx, deleteTx } from '../store.js';
import { payeeSuggestions } from '../stats.js';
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
      <span><i class="dot" style="background:${escapeHtml(c.colour)}"></i>${escapeHtml(c.name)}</span>
    </label>`).join('') + `
    <label class="chip chip-muted">
      <input type="radio" name="category" value=""${!selected ? ' checked' : ''}>
      <span>Decide later</span>
    </label>`;
}

/** Opens the editor. Pass a transaction to edit it; nothing to add a new one. */
export function openEditor(tx = null, preset = {}) {
  const isNew = !tx;
  const t = tx || { direction: 'out', currency: 'SGD', category: '', counterparty: '', notes: '', ...preset };
  const suggestions = payeeSuggestions(state.transactions);
  const foreign = t.currency && t.currency !== 'SGD';

  const { el, close } = openSheet({
    title: isNew ? 'Add transaction' : 'Edit transaction',
    body: `
      <form class="editor" novalidate>
        <div class="seg" role="radiogroup" aria-label="Direction">
          <label><input type="radio" name="direction" value="out"${t.direction !== 'in' ? ' checked' : ''}><span>Spent</span></label>
          <label><input type="radio" name="direction" value="in"${t.direction === 'in' ? ' checked' : ''}><span>Received</span></label>
        </div>
        <label class="amount-field">
          <span class="amount-prefix" data-prefix>${foreign ? escapeHtml(t.currency) : 'S$'}</span>
          <input name="amount" inputmode="decimal" autocomplete="off" placeholder="0.00" aria-label="Amount" value="${t.amount ? escapeHtml(t.amount) : ''}">
        </label>
        <label class="field">
          <span>Payee or description</span>
          <input name="counterparty" list="payee-list" autocomplete="off" autocapitalize="words" placeholder="e.g. Chicken rice" value="${escapeHtml(t.counterparty)}">
          <datalist id="payee-list">${suggestions.slice(0, 60).map((s) => `<option value="${escapeHtml(s.name)}">`).join('')}</datalist>
        </label>
        <fieldset class="field">
          <legend>Category</legend>
          <div class="chips" data-chips>${chipList(t.direction, t.category)}</div>
        </fieldset>
        <label class="check">
          <input type="checkbox" name="remember">
          <span>Always use this category for this payee</span>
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
        <p class="form-error" data-error hidden></p>
        <button type="submit" class="btn btn-primary btn-block btn-lg">${isNew ? 'Save' : 'Save changes'}</button>
        ${!isNew ? '<button type="button" class="btn btn-danger-ghost btn-block" data-delete>Delete</button>' : ''}
      </form>`,
  });

  const form = el.querySelector('form');
  const amount = form.elements.amount;
  const errorEl = form.querySelector('[data-error]');
  let categoryTouched = !isNew;

  // Focus inside the tap that opened the sheet, so iOS shows the keyboard.
  if (isNew) amount.focus();

  form.addEventListener('change', (e) => {
    if (e.target.name === 'direction') {
      const current = form.elements.category.value;
      form.querySelector('[data-chips]').innerHTML = chipList(e.target.value, current);
    }
    if (e.target.name === 'category') categoryTouched = true;
  });

  form.elements.counterparty.addEventListener('input', () => {
    if (categoryTouched) return;
    const guess = predictCategory(form.elements.counterparty.value, suggestions);
    const radio = [...form.querySelectorAll('input[name="category"]')].find((r) => r.value === guess);
    if (guess && radio) radio.checked = true;
    else if (guess) {
      form.querySelector('[data-chips]').innerHTML = chipList(form.elements.direction.value, guess);
    }
  });

  form.elements.currency.addEventListener('input', () => {
    const cur = form.elements.currency.value.trim().toUpperCase();
    form.querySelector('[data-prefix]').textContent = !cur || cur === 'SGD' ? 'S$' : cur;
    form.querySelector('[data-sgd]').hidden = !cur || cur === 'SGD';
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = form.elements;
    const value = Number(String(f.amount.value).replace(/[, ]/g, ''));
    const currency = (f.currency.value.trim() || 'SGD').toUpperCase();
    const showError = (m) => { errorEl.textContent = m; errorEl.hidden = false; };
    if (!(value > 0)) return showError('Enter an amount above 0.');
    if (!/^[A-Z]{3}$/.test(currency)) return showError('Currency must be 3 letters, like SGD or JPY.');
    const category = f.category.value;
    const remember = f.remember.checked;
    if (remember && (!category || !f.counterparty.value.trim())) return showError('Pick a payee and a category to remember them together.');
    const data = {
      amount: Math.round(value * 100) / 100,
      direction: f.direction.value,
      counterparty: f.counterparty.value.trim(),
      category,
      datetime: localInputToIso(f.datetime.value) || localInputToIso(sgtLocalInputValue()),
      currency,
      notes: f.notes.value.trim(),
    };
    if (currency !== 'SGD' && f.amount_sgd.value.trim()) data.amount_sgd = Number(f.amount_sgd.value);

    if (isNew) {
      close();
      const res = await addTx(data, { rememberCategory: remember });
      toast(res.queued ? 'Saved on this phone. It will sync when you are online.' : `Saved ${money(data.amount, currency)}`);
      return;
    }
    const patch = {};
    for (const k of Object.keys(data)) if (String(data[k] ?? '') !== String(t[k] ?? '')) patch[k] = data[k];
    if (!Object.keys(patch).length && !remember) { close(); return; }
    await withBusy(form.querySelector('[type="submit"]'), async () => {
      try {
        await updateTx(t.id, patch, { rememberCategory: remember });
        close();
        toast('Saved');
      } catch (err) {
        showError(err.message);
      }
    });
  });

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
