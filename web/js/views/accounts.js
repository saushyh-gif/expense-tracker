// Accounts: the total in SGD, Spending, each YouTrip wallet and Savings (not tracked).
// Each balance is the last balance you entered plus every transaction after it (money.js).
// Also: the one-account card on Home and its picker, shared here so both stay alike.

import { state, setAnchor, deleteAnchor, saveWallet, removeWallet, getHomeAccount, setHomeAccount } from '../store.js';
import { overall, balanceAt, anchorDiff, anchorHistory, savingsMoved, walletKey } from '../money.js';
import { escapeHtml, money, relativeTime, dayLabel, timeLabel, sgtNowParts } from '../format.js';
import { openSheet, confirmSheet, toast, errorToast, withBusy } from '../ui.js';

export const WALLET_CHOICES = ['SGD', 'JPY', 'USD', 'EUR', 'GBP', 'AUD', 'KRW', 'THB', 'MYR', 'CNY', 'HKD', 'TWD'];

export const walletLabel = (account, currency) => (account === 'Spending' ? 'Spending' : `${account} ${currency}`);

function keyParts(key) { const [account, currency] = key.split('|'); return { account, currency }; }

export function badge(key) {
  if (key === 'all') return '<span class="wallet-badge" aria-hidden="true">All</span>';
  const { account, currency } = keyParts(key);
  if (account === 'Spending') return '<span class="wallet-badge wb-spending" aria-hidden="true">DBS</span>';
  if (account === 'Savings') return '<span class="wallet-badge" aria-hidden="true">SAV</span>';
  return `<span class="wallet-badge wb-youtrip" aria-hidden="true">${escapeHtml(currency)}</span>`;
}

function ratesNote() {
  return state.config.rates_as_of ? `Rates as of ${relativeTime(state.config.rates_as_of)}` : 'Rates not taken yet';
}

const data = () => ({ accounts: state.accounts, transactions: state.transactions, anchors: state.anchors, rates: state.rates });

function sgdLine(r) {
  if (!r.approx || r.notSet) return '';
  if (r.sgd === null) return '<span class="approx">no rate yet</span>';
  return `<span class="approx">&#8776; ${escapeHtml(money(r.sgd))}</span>`;
}

// ---------- Home card ----------

function homeKey(o) {
  const k = getHomeAccount();
  if (k === 'all') return k;
  return o.rows.some((r) => r.key === k) ? k : 'Spending|SGD';
}

/** The one account Home shows (or the total), picked by you and remembered on this phone. */
export function homeAccountCard() {
  const o = overall(data());
  if (!o.rows.length) return '';
  const key = homeKey(o);
  const name = key === 'all' ? 'All accounts' : walletLabel(keyParts(key).account, keyParts(key).currency);
  let big;
  let note = '';
  if (key === 'all') {
    big = money(o.total);
    note = 'Spending plus YouTrip in SGD. Approximate: foreign wallets use exchange rates. Savings is not included.';
  } else {
    const r = o.rows.find((x) => x.key === key);
    big = r.notSet ? '-' : money(r.balance, r.currency);
    if (r.notSet) note = 'Balance not set yet. <a href="#accounts">Set it in Accounts</a>.';
    else if (r.approx && r.sgd !== null) note = `&#8776; ${escapeHtml(money(r.sgd))} at the latest rate`;
  }
  return `<section class="card acct-card">
    <button type="button" class="acct-pick" data-pick-account aria-label="Change account, now ${escapeHtml(name)}">${badge(key)}<span>${escapeHtml(name)}</span><span class="caret" aria-hidden="true">&#9662;</span></button>
    <p class="hero-num acct-num">${escapeHtml(big)}</p>
    ${note ? `<p class="hint acct-note">${note}</p>` : ''}
  </section>`;
}

export function bindHomeAccountCard(view) {
  view.querySelector('[data-pick-account]')?.addEventListener('click', openPickHomeAccount);
}

function openPickHomeAccount() {
  const o = overall(data());
  const key = homeKey(o);
  const row = (k, label, sub, amt) => `
    <button type="button" class="wallet wallet-btn" data-key="${escapeHtml(k)}" aria-pressed="${k === key}">
      ${badge(k)}
      <span class="wallet-main"><span class="wallet-name">${escapeHtml(label)}</span>${sub ? `<span class="wallet-sub">${escapeHtml(sub)}</span>` : ''}</span>
      <span class="wallet-amt">${amt}</span>
    </button>`;
  const rows = o.rows.map((r) => row(r.key, walletLabel(r.account, r.currency), r.notSet ? 'Not set yet' : '', `${r.notSet ? '-' : escapeHtml(money(r.balance, r.currency))}${sgdLine(r)}`)).join('')
    + row('all', 'All accounts', 'Total in SGD, approximate', escapeHtml(money(o.total)));
  const { el, close } = openSheet({ title: 'Show on Home', body: `<p class="hint">Pick the account Home shows. You can change it any time.</p><div class="acct-list">${rows}</div>` });
  el.querySelectorAll('[data-key]').forEach((b) => b.addEventListener('click', () => { setHomeAccount(b.dataset.key); close(); }));
}

// ---------- Accounts screen ----------

export function renderAccounts(view) {
  const o = overall(data());
  if (!state.accounts.length) {
    view.innerHTML = `<section class="card"><h2 class="card-title">Accounts are not set up yet</h2>
      <p class="hint">Run <strong>migrateV2</strong> in the Apps Script editor (see the README), then pull down to refresh.</p></section>`;
    return;
  }
  const block = (rows) => rows.map((r) => `
    <div class="wallet">
      ${badge(r.key)}
      <div class="wallet-main">
        <span class="wallet-name">${escapeHtml(walletLabel(r.account, r.currency))}</span>
        ${r.notSet ? '<span class="wallet-sub">Not set yet</span>' : ''}
        ${r.pending ? `<span class="wallet-sub">${r.pending} waiting for an exchange rate</span>` : ''}
        <div class="btn-row">
          <button type="button" class="btn btn-primary btn-sm" data-update="${escapeHtml(r.key)}">Update balance</button>
          <button type="button" class="btn btn-ghost btn-sm" data-history="${escapeHtml(r.key)}">History</button>
        </div>
      </div>
      <div class="wallet-amt">${r.notSet ? '-' : escapeHtml(money(r.balance, r.currency))}${sgdLine(r)}</div>
    </div>`).join('');
  const spending = o.rows.filter((r) => r.account === 'Spending');
  const yt = o.rows.filter((r) => r.account === 'YouTrip');
  const p = sgtNowParts();
  const monthStart = `${p.y}-${String(p.m).padStart(2, '0')}-01`;
  const moved = savingsMoved(state.transactions, monthStart, '9999-12-31');

  view.innerHTML = `
    <section class="card">
      <p class="eyebrow">Total (Spending + YouTrip)</p>
      <p class="hero-num">${escapeHtml(money(o.total))}</p>
      <p class="hint">${escapeHtml(ratesNote())}. Approximate for foreign wallets.${o.missingRates.length ? ` No rate yet for ${escapeHtml(o.missingRates.join(', '))}, so it is left out.` : ''}</p>
    </section>
    <h2 class="section-title">Spending (DBS/POSB)</h2>
    <section class="card">${block(spending)}</section>
    <h2 class="section-title">YouTrip wallets</h2>
    <section class="card">${block(yt)}<button type="button" class="btn btn-ghost btn-block" data-add-wallet>+ Add wallet</button></section>
    <h2 class="section-title">Savings</h2>
    <section class="card"><div class="wallet">${badge('Savings|SGD')}
      <div class="wallet-main"><span class="wallet-name">Savings</span><span class="wallet-sub">Not tracked. Only used as a transfer source or destination.</span></div>
      <div class="wallet-amt">${escapeHtml(money(moved, 'SGD', { sign: true }))}<span class="approx">moved in this month</span></div></div></section>
    <p class="hint pad">Balances are worked out from your latest "Update balance" plus every transaction after it. Split repayments never change balances: the full amount you paid left your account, and the full repayment arrived.</p>`;

  view.querySelectorAll('[data-update]').forEach((b) => b.addEventListener('click', () => openUpdateBalance(b.dataset.update)));
  view.querySelectorAll('[data-history]').forEach((b) => b.addEventListener('click', () => openHistory(b.dataset.history)));
  view.querySelector('[data-add-wallet]').addEventListener('click', openAddWallet);
}

function parseBalance(raw) {
  const s = String(raw).trim();
  if (!s) return NaN;
  const neg = /^\s*-/.test(s);
  const n = Number(s.replace(/[^0-9.]/g, ''));
  return neg ? -n : n;
}

export function diffText(diff, currency) {
  if (Math.abs(diff) < 0.005) return 'Spot on. Nothing was missed.';
  return `You were ${money(Math.abs(diff), currency)} off: ${diff < 0 ? 'the app thought you had more. Maybe an expense was missed.' : 'the app thought you had less. Maybe income was missed.'}`;
}

function openUpdateBalance(key) {
  const { account, currency } = keyParts(key);
  const computed = balanceAt(state.transactions, state.anchors, key).balance;
  const { el, close } = openSheet({
    title: `Update ${walletLabel(account, currency)}`,
    body: `
      <form class="editor" novalidate>
        <p class="hint">Type the balance you see in your ${account === 'Spending' ? 'DBS or POSB' : 'YouTrip'} app right now.</p>
        <div class="box-line"><span>This app thinks</span><strong>${escapeHtml(money(computed, currency))}</strong></div>
        <label class="field"><span>Real balance (${escapeHtml(currency)})</span><input name="balance" inputmode="decimal" autocomplete="off" placeholder="0.00"></label>
        <p class="hint" data-diff role="status"></p>
        <label class="field"><span>Note (optional)</span><input name="note" maxlength="200" placeholder="For example: checked after payday"></label>
        <p class="form-error" data-error hidden></p>
        <button class="btn btn-primary btn-block btn-lg" type="submit">Save balance</button>
      </form>`,
  });
  const form = el.querySelector('form');
  const err = form.querySelector('[data-error]');
  const diffEl = form.querySelector('[data-diff]');
  form.elements.balance.focus();
  form.elements.balance.addEventListener('input', () => {
    const v = parseBalance(form.elements.balance.value);
    diffEl.textContent = isFinite(v) ? diffText(anchorDiff(state.transactions, state.anchors, key, v), currency) : '';
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const v = parseBalance(form.elements.balance.value);
    if (!isFinite(v)) { err.textContent = 'Type the balance from your bank app.'; err.hidden = false; return; }
    const diff = anchorDiff(state.transactions, state.anchors, key, v);
    await withBusy(form.querySelector('[type="submit"]'), async () => {
      try {
        const anchor = await setAnchor(account, currency, v, form.elements.note.value.trim());
        close();
        toast(`Balance saved. ${diffText(diff, currency)}`, {
          action: 'Undo',
          onAction: () => deleteAnchor(anchor.id).then(() => toast('Balance removed')).catch(errorToast),
          ms: 8000,
        });
      } catch (ex) { err.textContent = ex.message; err.hidden = false; }
    });
  });
}

function openHistory(key) {
  const { account, currency } = keyParts(key);
  const list = anchorHistory(state.transactions, state.anchors, key);
  const rows = list.map((a) => {
    const d = a.diff;
    const txt = a.first ? 'Starting balance' : Math.abs(d) < 0.005 ? 'Matched' : `${money(Math.abs(d), currency)} off`;
    const date = String(a.datetime).slice(0, 10);
    return `<tr><td>${escapeHtml(dayLabel(date))} ${escapeHtml(timeLabel(a.datetime))}${a.note ? `<div class="hint">${escapeHtml(a.note)}</div>` : ''}</td>
      <td class="r">${escapeHtml(money(a.balance, currency))}</td><td class="r${!a.first && Math.abs(d) >= 0.005 ? ' warn-ink' : ''}">${escapeHtml(txt)}</td></tr>`;
  }).join('');
  const removable = account === 'YouTrip' && currency !== 'SGD';
  const { el, close } = openSheet({
    title: `${walletLabel(account, currency)} history`,
    body: `<p class="hint">Each time you updated the balance, and how far off the app was.</p>
      ${rows ? `<table class="simple"><thead><tr><th>When</th><th class="r">Balance</th><th class="r">Difference</th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="hint center">No balance entered yet.</p>'}
      ${removable ? '<button type="button" class="btn btn-danger btn-block" data-remove>Remove this wallet</button>' : ''}`,
  });
  el.querySelector('[data-remove]')?.addEventListener('click', async () => {
    close();
    const ok = await confirmSheet({
      title: `Remove YouTrip ${currency}?`,
      message: 'It disappears from Accounts and the total. Its balances and transactions stay in the Sheet, and adding the wallet again brings it back.',
      confirmLabel: 'Remove wallet',
      danger: true,
    });
    if (!ok) return;
    try {
      await removeWallet(currency);
      toast(`YouTrip ${currency} removed`, { action: 'Undo', onAction: () => saveWallet(currency).catch(errorToast) });
    } catch (ex) { errorToast(ex); }
  });
}

function openAddWallet() {
  const have = state.accounts.filter((a) => a.account === 'YouTrip' && a.tracked).map((a) => a.currency);
  const choices = WALLET_CHOICES.filter((c) => !have.includes(c));
  const { el, close } = openSheet({
    title: 'Add a YouTrip wallet',
    body: `<p class="hint">Pick the currency. You can set its balance afterwards.</p>
      <div class="chips">${choices.map((c) => `<button type="button" class="chip-btn" data-cur="${c}">${c}</button>`).join('')}</div>
      ${choices.length ? '' : '<p class="hint">You already have every wallet on the list.</p>'}`,
  });
  el.querySelectorAll('[data-cur]').forEach((b) => b.addEventListener('click', async () => {
    try {
      await withBusy(b, () => saveWallet(b.dataset.cur));
      close();
      toast(`YouTrip ${b.dataset.cur} added. Tap Update balance to set it.`);
    } catch (ex) { errorToast(ex); }
  }));
}

export { walletKey };
