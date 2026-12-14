// Home: allowance left (hero figure + meter), this period's totals versus last period,
// spending per category (meter list against each budget), and recent transactions.

import { state } from '../store.js';
import { homeModel, needsCategory, pendingDuplicates } from '../stats.js';
import { escapeHtml, money, relativeTime } from '../format.js';
import { txRow, emptyState, bindTxList } from './components.js';
import { openEditor, deleteWithUndo } from './editor.js';
import { homeAccountCard, bindHomeAccountCard } from './accounts.js';

const STATUS_TEXT = { warn: 'Nearly at budget', over: 'Over budget' };

function meter(ratio, status, label) {
  const pct = Math.max(0, Math.min(1, ratio || 0)) * 100;
  return `<div class="meter" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}" aria-label="${escapeHtml(label)}">
    <span class="meter-fill meter-${status}" style="width:${pct.toFixed(1)}%"></span></div>`;
}

function changeText(change) {
  if (change === null) return '<span class="delta">No spending yet last month to compare</span>';
  if (Math.abs(change) < 1) return '<span class="delta">Same as this point last month</span>';
  const up = change > 0;
  return `<span class="delta ${up ? 'delta-up' : 'delta-down'}"><span aria-hidden="true">${up ? '▲' : '▼'}</span> ${Math.abs(Math.round(change))}% ${up ? 'more' : 'less'} than this point last month</span>`;
}

export function renderHome(view) {
  const m = homeModel(state.transactions, state.categories, state.config, Date.now(), state.splitLinks);
  const inbox = needsCategory(state.transactions).length;
  const dups = pendingDuplicates(state.transactions).length;
  const recent = state.transactions.filter((t) => !t.deleted).slice(0, 8);

  let hero;
  if (m.allowance > 0) {
    const status = m.left < 0 ? 'over' : m.usedRatio >= 0.8 ? 'warn' : 'ok';
    hero = `
      <p class="eyebrow">Allowance left · ${escapeHtml(m.period.label)}</p>
      <p class="hero-num ${m.left < 0 ? 'neg' : ''}">${money(m.left)}</p>
      ${meter(m.usedRatio, status, 'Allowance used')}
      <p class="hero-sub">${money(m.current.spent)} of ${money(m.allowance)} spent · ${m.period.daysLeft} ${m.period.daysLeft === 1 ? 'day' : 'days'} left${m.left > 0 ? ` · about <strong>${money(m.perDay)}</strong> a day` : ''}</p>
      ${status !== 'ok' ? `<p class="status-line status-${status}"><span aria-hidden="true">${status === 'over' ? '⛔' : '⚠️'}</span> ${status === 'over' ? `Over your allowance by ${money(-m.left)}` : 'You have used 80% or more of your allowance'}</p>` : ''}`;
  } else {
    hero = `
      <p class="eyebrow">Spent · ${escapeHtml(m.period.label)}</p>
      <p class="hero-num">${money(m.current.spent)}</p>
      <a class="btn btn-ghost" href="#settings">Set your monthly allowance to see what is left</a>`;
  }

  const total = m.current.spent;
  const catRows = m.categories.map((c) => {
    const hasBudget = c.budget !== null;
    const ratio = hasBudget ? c.spent / c.budget : total > 0 ? c.spent / total : 0;
    const figure = hasBudget ? `${money(c.spent)} <span class="of">of ${money(c.budget, 'SGD', { decimals: 0 })}</span>` : money(c.spent);
    const note = hasBudget
      ? (c.status === 'over' ? `Over by ${money(c.spent - c.budget)}` : `${money(c.budget - c.spent)} left`)
      : `${total > 0 ? Math.round((c.spent / total) * 100) : 0}% of spending`;
    return `
      <li>
        <button type="button" class="meter-row" data-cat="${escapeHtml(c.key)}">
          <span class="meter-name"><i class="dot" style="background:${escapeHtml(c.colour)}"></i>${escapeHtml(c.name)}</span>
          <span class="meter-fig">${figure}</span>
          ${meter(ratio, hasBudget ? c.status : 'plain', `${c.name} ${hasBudget ? 'budget used' : 'share of spending'}`)}
          <span class="meter-note ${c.status === 'over' || c.status === 'warn' ? `status-${c.status}` : ''}">${c.status === 'over' || c.status === 'warn' ? `<span aria-hidden="true">${c.status === 'over' ? '⛔' : '⚠️'}</span> ${STATUS_TEXT[c.status]} · ` : ''}${note}</span>
        </button>
      </li>`;
  }).join('');

  view.innerHTML = `
    ${homeAccountCard()}
    <section class="card hero">${hero}</section>

    <section class="kpis" aria-label="This period">
      <div class="kpi"><span class="kpi-label">Spent</span><span class="kpi-num">${money(m.current.spent)}</span>${changeText(m.change)}</div>
      <div class="kpi"><span class="kpi-label">Received</span><span class="kpi-num">${money(m.current.income)}</span><span class="delta">Last month ${money(m.lastFull.income)}</span></div>
      <div class="kpi"><span class="kpi-label">Net</span><span class="kpi-num ${m.current.net < 0 ? 'neg' : 'pos'}">${money(m.current.net, 'SGD', { sign: true })}</span><span class="delta">Last month ${money(m.lastFull.net, 'SGD', { sign: true })}</span></div>
    </section>

    ${inbox || dups ? `<a class="callout" href="#inbox"><span><strong>${inbox + dups}</strong> to review${dups ? ` (${dups} possible duplicate${dups > 1 ? 's' : ''})` : ''}</span><span aria-hidden="true">›</span></a>` : ''}
    ${m.current.pendingFx ? `<p class="hint">${m.current.pendingFx} foreign-currency spend${m.current.pendingFx > 1 ? 's are' : ' is'} waiting for an exchange rate and not counted yet.</p>` : ''}

    <section class="card">
      <h2 class="card-title">Spending by category</h2>
      ${catRows ? `<ul class="meter-list">${catRows}</ul>` : emptyState('Nothing spent yet', 'Spending this period will show here by category.')}
    </section>

    <section class="card card-flush">
      <div class="card-head"><h2 class="card-title">Recent</h2><a href="#tx" class="link-btn">See all</a></div>
      ${recent.length ? `<ul class="tx-list" data-list>${recent.map((t) => txRow(t, { showDate: true })).join('')}</ul>`
        : emptyState('No transactions yet', 'Tap + to add one, or wait for your next DBS alert email.')}
    </section>

    <p class="footnote">Emails last checked ${escapeHtml(relativeTime(state.config.last_ingest_at))}.</p>`;

  bindHomeAccountCard(view);
  view.querySelectorAll('[data-cat]').forEach((b) => b.addEventListener('click', () => {
    const cat = b.dataset.cat === '' ? '__none__' : b.dataset.cat;
    location.hash = `#tx?category=${encodeURIComponent(cat)}&month=${m.period.start.slice(0, 7)}`;
  }));
  const list = view.querySelector('[data-list]');
  if (list) {
    bindTxList(list, {
      onEdit: (id) => openEditor(state.transactions.find((t) => t.id === id)),
      onDelete: (id) => deleteWithUndo(state.transactions.find((t) => t.id === id)),
    });
  }
}
