// Settings: allowance, categories with budgets, payee rules, export, connection.

import { state, saveCategory, deleteCategory, saveRule, deleteRule, setConfig, refresh, clearCache } from '../store.js';
import { escapeHtml, money, relativeTime } from '../format.js';
import { openSheet, toast, errorToast, confirmSheet, withBusy, categoryOptions } from '../ui.js';
import { getConnection, forgetConnection, isMock } from '../api.js';
import { resetMockData } from '../mock.js';
import { downloadCsv } from './transactions.js';

const PALETTE = ['#F97316', '#3B82F6', '#22C55E', '#EC4899', '#A855F7', '#6366F1', '#14B8A6', '#16A34A', '#0EA5E9', '#F59E0B', '#EF4444', '#6B7280'];

const TRANSFER_TARGETS = ['Savings', 'YouTrip'];

function ruleTarget(r) {
  const dir = r.direction === 'in' ? ' (money in)' : r.direction === 'out' ? ' (money out)' : '';
  return (r.type === 'transfer' ? `Transfer: ${r.to_account}` : r.category) + dir;
}

export function renderSettings(view) {
  const c = state.config;
  const conn = getConnection();
  view.innerHTML = `
    <section class="card">
      <h2 class="card-title">Allowance</h2>
      <form class="inline-form" data-allowance>
        <label class="field"><span>Monthly allowance (SGD)</span>
          <input name="allowance" inputmode="decimal" value="${escapeHtml(c.monthly_allowance || '')}" placeholder="e.g. 600"></label>
        <label class="field"><span>Period starts on day</span>
          <input name="reset" inputmode="numeric" value="${escapeHtml(c.allowance_reset_day || 1)}"></label>
        <button class="btn btn-primary" type="submit">Save</button>
      </form>
      <p class="hint">Use day 1 for calendar months, or the day your allowance arrives (1 to 28).</p>
    </section>

    <section class="card card-flush">
      <div class="card-head"><h2 class="card-title">Categories and budgets</h2><button type="button" class="link-btn" data-add-cat>Add</button></div>
      <ul class="settings-list">
        ${state.categories.map((cat) => `
          <li><button type="button" class="settings-row" data-cat="${escapeHtml(cat.name)}">
            <span><i class="dot" style="background:${escapeHtml(cat.colour)}"></i>${escapeHtml(cat.name)}</span>
            <span class="muted">${cat.type === 'income' ? 'Income' : cat.type === 'both' ? 'In and out' : 'Spending'}${cat.budget !== '' && cat.budget !== null && Number(cat.budget) > 0 ? ` · ${money(cat.budget, 'SGD', { decimals: 0 })}/mo` : ''}</span>
          </button></li>`).join('')}
      </ul>
    </section>

    <section class="card card-flush">
      <div class="card-head"><h2 class="card-title">Payee rules</h2><button type="button" class="link-btn" data-add-rule>Add</button></div>
      <p class="hint pad">A payee containing the pattern gets the category automatically, or becomes a transfer to one of your accounts. Rules are checked top to bottom.</p>
      <ul class="settings-list">
        ${state.rules.length ? state.rules.map((r) => `
          <li class="settings-row static">
            <span><code>${escapeHtml(r.pattern)}</code> <span class="muted">→ ${escapeHtml(ruleTarget(r))}</span></span>
            <button type="button" class="link-btn danger" data-del-rule="${escapeHtml(r.pattern)}" aria-label="Delete rule ${escapeHtml(r.pattern)}">Delete</button>
          </li>`).join('') : '<li class="settings-row static muted">No rules yet. Tick "Always use this category" when you categorise something.</li>'}
      </ul>
    </section>

    <section class="card">
      <h2 class="card-title">Data</h2>
      <div class="btn-stack">
        <button type="button" class="btn btn-ghost" data-export>Export all transactions (CSV)</button>
        <button type="button" class="btn btn-ghost" data-refresh>Refresh now</button>
      </div>
      <p class="hint">Emails last checked ${escapeHtml(relativeTime(c.last_ingest_at))}. Your Google Sheet is the master copy; you can edit it directly too.</p>
    </section>

    <section class="card">
      <h2 class="card-title">Connection</h2>
      ${isMock()
        ? `<p class="hint">Demo mode: data is fake and stays in this browser.</p>
           <div class="btn-stack"><button type="button" class="btn btn-ghost" data-reset-demo>Reset demo data</button>
           <button type="button" class="btn btn-ghost" data-exit-demo>Leave demo mode</button></div>`
        : `<p class="hint">Connected to <code>${escapeHtml(conn.url.replace(/^https:\/\/script\.google\.com\/macros\/s\/(.{6}).*(.{6})\/exec$/, 'script.google.com/.../$1...$2/exec'))}</code></p>
           <button type="button" class="btn btn-danger-ghost btn-block" data-disconnect>Disconnect this phone</button>`}
    </section>
    <p class="footnote">Expense Tracker · all amounts in SGD unless shown</p>`;

  view.querySelector('[data-allowance]').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target.elements;
    const allowance = Number(f.allowance.value || 0);
    const reset = Number(f.reset.value || 1);
    if (!(allowance >= 0)) return errorToast(new Error('Allowance must be a number'));
    if (!(reset >= 1 && reset <= 28 && Number.isInteger(reset))) return errorToast(new Error('Day must be a whole number from 1 to 28'));
    await withBusy(e.target.querySelector('button'), async () => {
      try {
        await setConfig('monthly_allowance', allowance);
        await setConfig('allowance_reset_day', reset);
        toast('Allowance saved');
      } catch (err) { errorToast(err); }
    });
  });

  view.querySelectorAll('[data-cat]').forEach((b) => b.addEventListener('click', () => openCategory(state.categories.find((x) => x.name === b.dataset.cat))));
  view.querySelector('[data-add-cat]').addEventListener('click', () => openCategory(null));
  view.querySelector('[data-add-rule]').addEventListener('click', openRule);
  view.querySelectorAll('[data-del-rule]').forEach((b) => b.addEventListener('click', async () => {
    if (!(await confirmSheet({ title: 'Delete rule?', message: `Payees matching "${b.dataset.delRule}" will no longer be categorised automatically. Existing transactions keep their category.`, confirmLabel: 'Delete rule', danger: true }))) return;
    try { await deleteRule(b.dataset.delRule); toast('Rule deleted'); } catch (e) { errorToast(e); }
  }));
  view.querySelector('[data-export]').addEventListener('click', () => downloadCsv(state.transactions.filter((t) => !t.deleted), 'all'));
  view.querySelector('[data-refresh]').addEventListener('click', (e) => withBusy(e.target, () => refresh().then(() => toast('Up to date')).catch(errorToast)));
  view.querySelector('[data-disconnect]')?.addEventListener('click', async () => {
    if (!(await confirmSheet({ title: 'Disconnect this phone?', message: 'The secret and the offline copy are removed from this phone. Your Google Sheet is not touched. You will need the URL and secret to connect again.', confirmLabel: 'Disconnect', danger: true }))) return;
    forgetConnection();
    clearCache();
    location.hash = '#home';
    location.reload();
  });
  view.querySelector('[data-reset-demo]')?.addEventListener('click', () => { resetMockData(); clearCache(); location.reload(); });
  view.querySelector('[data-exit-demo]')?.addEventListener('click', () => { localStorage.removeItem('et.mock'); clearCache(); location.href = location.pathname; });
}

function openCategory(cat) {
  const isNew = !cat;
  const c = cat || { name: '', type: 'expense', colour: PALETTE[state.categories.length % PALETTE.length], budget: '' };
  const { el, close } = openSheet({
    title: isNew ? 'New category' : 'Edit category',
    body: `
      <form class="editor" novalidate>
        <label class="field"><span>Name</span><input name="name" value="${escapeHtml(c.name)}" autocapitalize="sentences" required></label>
        <div class="seg seg-3" role="radiogroup" aria-label="Type">
          ${[['expense', 'Spending'], ['income', 'Income'], ['both', 'Both']].map(([v, l]) => `<label><input type="radio" name="type" value="${v}"${c.type === v ? ' checked' : ''}><span>${l}</span></label>`).join('')}
        </div>
        <label class="field"><span>Monthly budget in SGD (optional)</span><input name="budget" inputmode="decimal" value="${escapeHtml(c.budget ?? '')}" placeholder="No budget"></label>
        <fieldset class="field"><legend>Colour</legend>
          <div class="swatches">${PALETTE.map((p) => `<label class="swatch"><input type="radio" name="colour" value="${p}"${p.toLowerCase() === String(c.colour).toLowerCase() ? ' checked' : ''}><span style="background:${p}" aria-label="${p}"></span></label>`).join('')}</div>
        </fieldset>
        <p class="form-error" data-error hidden></p>
        <button class="btn btn-primary btn-block btn-lg" type="submit">Save</button>
        ${!isNew ? `
          <details class="more"><summary>Delete this category</summary>
            <label class="field"><span>Move its transactions to</span>
              <select name="reassign">${categoryOptions(state.categories.filter((x) => x.name !== c.name), '', { blankLabel: 'Needs categorising' })}</select></label>
            <button type="button" class="btn btn-danger btn-block" data-delete>Delete category</button>
          </details>` : ''}
      </form>`,
  });
  const form = el.querySelector('form');
  const err = form.querySelector('[data-error]');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = form.elements;
    const name = f.name.value.trim();
    if (!name) { err.textContent = 'Give it a name.'; err.hidden = false; return; }
    const budget = f.budget.value.trim() === '' ? '' : Number(f.budget.value);
    if (budget !== '' && !(budget >= 0)) { err.textContent = 'Budget must be a number.'; err.hidden = false; return; }
    await withBusy(form.querySelector('[type="submit"]'), async () => {
      try {
        await saveCategory({ name, type: f.type.value, colour: f.colour.value || c.colour, budget, oldName: isNew ? undefined : c.name });
        close();
        toast('Category saved');
      } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    });
  });
  form.querySelector('[data-delete]')?.addEventListener('click', async () => {
    const to = form.elements.reassign.value;
    close();
    if (!(await confirmSheet({ title: `Delete ${c.name}?`, message: `Its transactions move to ${to || 'Needs categorising'} and its payee rules are removed. This cannot be undone from the app.`, confirmLabel: 'Delete category', danger: true }))) return;
    try { await deleteCategory(c.name, to); toast('Category deleted'); } catch (ex) { errorToast(ex); }
  });
}

function openRule() {
  const { el, close } = openSheet({
    title: 'New payee rule',
    body: `
      <form class="editor" novalidate>
        <label class="field"><span>Payee contains</span><input name="pattern" autocapitalize="characters" placeholder="e.g. GRAB or KOPI CORNER"></label>
        <label class="field"><span>Category</span><select name="category">${categoryOptions(state.categories, '', { includeBlank: false })}<optgroup label="Not spending: a transfer">${TRANSFER_TARGETS.map((a) => `<option value="transfer:${a}">Transfer to or from ${a}</option>`).join('')}</optgroup></select></label>
        <p class="hint">Tip: wrap a pattern in slashes for a regular expression, like /^GRAB\\*/.</p>
        <p class="form-error" data-error hidden></p>
        <button class="btn btn-primary btn-block btn-lg" type="submit">Save rule</button>
      </form>`,
  });
  const form = el.querySelector('form');
  form.elements.pattern.focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = form.querySelector('[data-error]');
    const pattern = form.elements.pattern.value.trim();
    if (!pattern) { err.textContent = 'Type part of the payee name.'; err.hidden = false; return; }
    await withBusy(form.querySelector('[type="submit"]'), async () => {
      try {
        const choice = form.elements.category.value;
        const res = choice.startsWith('transfer:')
          ? await saveRule(pattern, '', { type: 'transfer', to_account: choice.slice(9) })
          : await saveRule(pattern, choice);
        close();
        toast(res.applied ? `Rule saved and applied to ${res.applied} transaction${res.applied > 1 ? 's' : ''}` : 'Rule saved');
      } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    });
  });
}
