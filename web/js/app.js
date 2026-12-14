// App shell: routing between tabs, pull to refresh, offline banner, service worker.

import { state, subscribe, loadCache, refresh, flushOutbox, onBackgroundFailure, splitIdx } from './store.js';
import { needsLinking } from './money.js';
import { isConnected, isMock } from './api.js';
import { needsCategory, pendingDuplicates } from './stats.js';
import { relativeTime } from './format.js';
import { toast, errorToast } from './ui.js';
import { renderHome } from './views/home.js';
import { renderTransactions, setFiltersFromHash } from './views/transactions.js';
import { renderInbox } from './views/inbox.js';
import { renderAccounts } from './views/accounts.js';
import { renderBudget } from './views/budget.js';
import { renderCashflow } from './views/cashflow.js';
import { renderSettings } from './views/settings.js';
import { renderSetup } from './views/setup.js';
import { openEditor } from './views/editor.js';

const ROUTES = {
  home: { title: 'Home', render: renderHome },
  tx: { title: 'Transactions', render: renderTransactions },
  accounts: { title: 'Accounts', render: renderAccounts },
  budget: { title: 'Budget', render: renderBudget },
  cashflow: { title: 'Cash flow', render: renderCashflow, tab: 'home' },
  inbox: { title: 'Inbox', render: renderInbox, tab: 'home' },
  more: { title: 'More', render: renderSettings },
  settings: { title: 'More', render: renderSettings, tab: 'more' }, // old links
};

const $ = (s) => document.querySelector(s);
const view = $('#view');

function currentRoute() {
  const [name, query] = location.hash.replace(/^#/, '').split('?');
  return { name: ROUTES[name] ? name : 'home', params: new URLSearchParams(query || '') };
}

let lastRenderedRoute = '';
function render() {
  if (!isConnected()) {
    document.body.classList.add('no-shell');
    $('#title').textContent = 'Expense Tracker';
    renderSetup(view, start);
    return;
  }
  document.body.classList.remove('no-shell');
  const { name, params } = currentRoute();
  if (name === 'tx' && lastRenderedRoute !== location.hash) setFiltersFromHash(params);
  const route = ROUTES[name];
  $('#title').textContent = route.title + (isMock() ? ' (demo)' : '');
  const tab = route.tab || name;
  document.querySelectorAll('.tabbar a').forEach((a) => a.setAttribute('aria-current', a.dataset.route === tab ? 'page' : 'false'));
  const keepScroll = lastRenderedRoute === location.hash;
  const y = window.scrollY;
  // Keep the search box focused while results redraw.
  const focused = document.activeElement && view.contains(document.activeElement) ? document.activeElement.dataset.f : null;
  if (focused === 'q' && keepScroll) { updateChrome(); return; } // the search box redraws its own results
  route.render(view);
  if (keepScroll) window.scrollTo(0, y); else window.scrollTo(0, 0);
  lastRenderedRoute = location.hash;
  updateChrome();
}

function updateChrome() {
  const n = needsCategory(state.transactions).length + pendingDuplicates(state.transactions).length + needsLinking(state.transactions, splitIdx()).length;
  const badge = $('#inbox-badge');
  badge.textContent = n > 99 ? '99+' : String(n);
  badge.hidden = n === 0;
  const sync = $('#sync');
  if (state.syncing) sync.textContent = 'Syncing...';
  else if (state.outbox.length) sync.textContent = `${state.outbox.length} waiting to sync`;
  else if (state.loadedAt) sync.textContent = `Updated ${relativeTime(state.loadedAt)}`;
  else sync.textContent = '';
  const banner = $('#banner');
  if (!navigator.onLine) {
    banner.hidden = false;
    banner.textContent = 'Offline. Showing your last synced data. New entries are saved on this phone and sync later.';
  } else if (state.error && state.error.unauthorised) {
    banner.hidden = false;
    banner.innerHTML = 'The secret was not accepted. <a href="#settings">Reconnect in Settings</a>.';
  } else if (state.error) {
    banner.hidden = false;
    banner.textContent = `Could not refresh: ${state.error.message}. Pull down to try again.`;
  } else {
    banner.hidden = true;
  }
}

async function sync({ quiet = true } = {}) {
  try {
    await refresh();
  } catch (e) {
    if (!quiet) errorToast(e);
  }
}

// ---------- pull to refresh ----------
function setupPullToRefresh() {
  const ptr = $('#ptr');
  let startY = null;
  let pulled = 0;
  window.addEventListener('touchstart', (e) => {
    if (window.scrollY > 0 || document.body.classList.contains('sheet-open')) { startY = null; return; }
    startY = e.touches[0].clientY;
    pulled = 0;
  }, { passive: true });
  window.addEventListener('touchmove', (e) => {
    if (startY === null) return;
    pulled = Math.max(0, e.touches[0].clientY - startY);
    const d = Math.min(pulled, 110);
    ptr.style.transform = `translateY(${d - 50}px)`;
    ptr.classList.toggle('ready', pulled > 80);
    ptr.textContent = pulled > 80 ? 'Release to refresh' : 'Pull to refresh';
  }, { passive: true });
  window.addEventListener('touchend', async () => {
    if (startY === null) return;
    startY = null;
    if (pulled > 80) {
      ptr.textContent = 'Refreshing...';
      ptr.style.transform = 'translateY(10px)';
      await sync({ quiet: false });
    }
    ptr.style.transform = '';
    ptr.classList.remove('ready');
  });
}

let started = false;
function start() {
  render();
  if (started) { sync(); return; }
  started = true;
  sync();
}

function init() {
  if (new URLSearchParams(location.search).has('mock')) localStorage.setItem('et.mock', '1');
  loadCache();
  subscribe(() => {
    if (!isConnected()) return;
    if (document.body.classList.contains('sheet-open')) { updateChrome(); pendingRender = true; return; }
    render();
  });
  onBackgroundFailure((msg) => toast(msg, { error: true, ms: 7000 }));

  window.addEventListener('hashchange', render);
  window.addEventListener('online', () => { updateChrome(); flushOutbox().then(() => sync()); });
  window.addEventListener('offline', updateChrome);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && isConnected()) sync(); });

  // When the last sheet closes, catch up on any redraw we skipped.
  new MutationObserver(() => {
    if (pendingRender && !document.body.classList.contains('sheet-open')) { pendingRender = false; render(); }
  }).observe(document.body, { attributes: true, attributeFilter: ['class'] });

  $('#fab').addEventListener('click', () => openEditor());
  setupPullToRefresh();
  setInterval(updateChrome, 60000);

  if ('serviceWorker' in navigator && !isMock()) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
  start();
}

let pendingRender = false;
init();
