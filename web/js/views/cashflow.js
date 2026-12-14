// Cash flow: money in and out of a month, by week (1st to 7th, 8th to 14th, ...), or the last
// six months side by side. Tap a bar for its amounts; the table under the chart lists them all.

import { state, splitIdx } from '../store.js';
import { cashflow, monthlyFlows } from '../charts.js';
import { monthKeyAt, addMonths } from '../budget.js';
import { escapeHtml, money, monthLabel } from '../format.js';
import { flowBars, barLegend, flowTotals } from './figure.js';

const ui = { view: 'weeks', month: '', tip: -1 };

function firstMonth() {
  let first = '';
  for (const t of state.transactions) {
    const k = String(t.datetime || '').slice(0, 7);
    if (!t.deleted && /^\d{4}-\d{2}$/.test(k) && (!first || k < first)) first = k;
  }
  return first;
}

function table(buckets, head) {
  return `<details class="flow-table"><summary>Show as a table</summary>
    <table class="simple"><thead><tr><th>${head}</th><th class="r">In</th><th class="r">Out</th><th class="r">Net</th></tr></thead>
    <tbody>${buckets.map((b) => `<tr><td>${escapeHtml(b.label)}</td><td class="r">${escapeHtml(money(b.inflow))}</td><td class="r">${escapeHtml(money(b.outflow))}</td><td class="r">${escapeHtml(money(b.inflow - b.outflow, 'SGD', { sign: true }))}</td></tr>`).join('')}</tbody></table></details>`;
}

const NOTES = `<p class="hint pad">Transfers between your own accounts are not counted. Split repayments lower the original expense, in the month of the expense, instead of counting as money in. Weeks run 1st to 7th, 8th to 14th, and so on.</p>`;

export function renderCashflow(view) {
  const cur = monthKeyAt(Date.now());
  if (!ui.month || ui.month > cur) ui.month = cur;
  const first = firstMonth() || cur;
  const idx = splitIdx();
  let html = `<div class="seg seg-btn" role="group" aria-label="Chart">
      <button type="button" data-v="weeks" aria-pressed="${ui.view === 'weeks'}">By week</button>
      <button type="button" data-v="months" aria-pressed="${ui.view === 'months'}">Last 6 months</button></div>`;

  if (ui.view === 'months') {
    const ms = monthlyFlows(state, cur, 6, idx);
    const tip = ms[ui.tip] ? `${ms[ui.tip].label}: in ${money(ms[ui.tip].inflow)}, out ${money(ms[ui.tip].outflow)}` : 'Tap a month to see the amounts';
    html += `<section class="card"><p class="tip">${escapeHtml(tip)}</p>${flowBars(ms, { selected: ui.tip })}${barLegend()}${table(ms, 'Month')}</section>${NOTES}`;
  } else {
    const cf = cashflow(state, ui.month, idx);
    html += `<div class="monthnav">
        <button type="button" data-month="-1" aria-label="Previous month"${ui.month <= first ? ' disabled' : ''}>‹</button>
        <b>${escapeHtml(monthLabel(ui.month))}</b>
        <button type="button" data-month="1" aria-label="Next month"${ui.month >= cur ? ' disabled' : ''}>›</button></div>`;
    if (!cf.inflow && !cf.outflow) {
      html += `<section class="card"><p class="empty-title">Nothing in or out</p><p class="hint">No money moved in ${escapeHtml(monthLabel(ui.month))}${ui.month < first ? ', before you started tracking' : ''}.</p></section>`;
    } else {
      const w = cf.weeks[ui.tip];
      const tip = w ? `${w.label}: in ${money(w.inflow)}, out ${money(w.outflow)}` : 'Tap a week to see the amounts';
      html += `<section class="card">${flowTotals(cf)}<p class="tip">${escapeHtml(tip)}</p>${flowBars(cf.weeks, { selected: ui.tip })}${barLegend()}${table(cf.weeks, 'Week')}
        ${cf.pendingFx ? `<p class="hint">${cf.pendingFx} foreign amount${cf.pendingFx > 1 ? 's are' : ' is'} waiting for an exchange rate and not counted yet.</p>` : ''}</section>`;
    }
    html += NOTES;
  }
  view.innerHTML = html;

  view.querySelectorAll('[data-v]').forEach((b) => b.addEventListener('click', () => { ui.view = b.dataset.v; ui.tip = -1; renderCashflow(view); }));
  view.querySelectorAll('[data-month]').forEach((b) => b.addEventListener('click', () => {
    ui.month = addMonths(ui.month, Number(b.dataset.month));
    ui.tip = -1;
    renderCashflow(view);
  }));
  view.querySelectorAll('[data-bar]').forEach((r) => r.addEventListener('click', () => {
    const i = Number(r.dataset.bar);
    ui.tip = ui.tip === i ? -1 : i;
    renderCashflow(view);
  }));
}
