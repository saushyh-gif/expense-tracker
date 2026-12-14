// App state with a local cache, so the app opens instantly and still shows your data offline.
// New transactions added while offline wait in an "outbox" and are sent when you are back online.

import { call, ApiError } from './api.js';
import { sortNewestFirst } from './stats.js';
import { splitIndex } from './money.js';

const CACHE_KEY = 'et.cache';
const OUTBOX_KEY = 'et.outbox';

const listeners = new Set();
export const state = {
  transactions: [],
  categories: [],
  rules: [],
  config: { monthly_allowance: 0, allowance_reset_day: 1, last_ingest_at: '', rates_as_of: '' },
  accounts: [],
  anchors: [],
  rates: {},
  splitLinks: [],
  budgets: [],
  loadedAt: '',
  syncing: false,
  error: null,
  outbox: [],
};

export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit() { listeners.forEach((fn) => fn(state)); }

function persist() {
  const { transactions, categories, rules, config, loadedAt, accounts, anchors, rates, splitLinks, budgets } = state;
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify({ transactions: transactions.filter((t) => !t._pending), categories, rules, config, loadedAt, accounts, anchors, rates, splitLinks, budgets }));
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(state.outbox));
  } catch { /* storage full: the app still works, just without the offline copy */ }
}

export function loadCache() {
  try {
    const c = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
    if (c) Object.assign(state, c);
    state.outbox = JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]');
    for (const op of state.outbox) state.transactions.push({ ...op.tx, id: op.tempId, _pending: true });
    state.transactions = sortNewestFirst(state.transactions);
  } catch { /* ignore a corrupt cache */ }
  emit();
}

export function clearCache() {
  localStorage.removeItem(CACHE_KEY);
  localStorage.removeItem(OUTBOX_KEY);
  Object.assign(state, { transactions: [], categories: [], rules: [], outbox: [], loadedAt: '', accounts: [], anchors: [], rates: {}, splitLinks: [], budgets: [] });
}

export async function refresh() {
  if (state.syncing) return;
  state.syncing = true;
  state.error = null;
  emit();
  try {
    await flushOutbox();
    const data = await call('bootstrap');
    const pending = state.transactions.filter((t) => t._pending);
    state.transactions = sortNewestFirst([...data.transactions, ...pending]);
    state.categories = data.categories;
    state.rules = data.rules;
    state.config = data.config;
    state.accounts = data.accounts || [];
    state.anchors = data.anchors || [];
    state.rates = data.rates || {};
    state.splitLinks = data.splitLinks || [];
    state.budgets = data.budgets || [];
    state.loadedAt = new Date().toISOString();
    persist();
  } catch (e) {
    state.error = e;
    throw e;
  } finally {
    state.syncing = false;
    emit();
  }
}

// ---------- transactions ----------

export async function addTx(tx, { rememberCategory = false } = {}) {
  const tempId = `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  state.outbox.push({ tempId, tx, rememberCategory });
  state.transactions = sortNewestFirst([{ ...tx, id: tempId, source: 'manual', deleted: false, dup_of: '', amount_sgd: tx.currency === 'SGD' ? tx.amount : '', _pending: true }, ...state.transactions]);
  persist();
  emit();
  await flushOutbox();
  const queued = state.outbox.some((o) => o.tempId === tempId);
  const savedId = savedIds.get(tempId);
  savedIds.delete(tempId);
  return { queued, tx: savedId ? state.transactions.find((t) => t.id === savedId) || null : null };
}

// tempId to the saved row's id, so addTx can hand back the row the server created.
const savedIds = new Map();

let flushing = null;
export function flushOutbox() {
  if (!flushing) flushing = doFlush().finally(() => { flushing = null; });
  return flushing;
}

async function doFlush() {
  let changedRules = false;
  while (state.outbox.length) {
    const op = state.outbox[0];
    try {
      // tempId doubles as the clientId: a retry after a lost reply returns the saved row, not a copy.
      const res = await call('add', { tx: op.tx, rememberCategory: op.rememberCategory, clientId: op.tempId });
      state.transactions = sortNewestFirst(state.transactions.map((t) => (t.id === op.tempId ? res.tx : t)));
      savedIds.set(op.tempId, res.tx.id);
      if (res.rule) changedRules = true;
    } catch (e) {
      if (e instanceof ApiError && (e.offline || e.unauthorised)) break; // keep it queued
      state.transactions = state.transactions.filter((t) => t.id !== op.tempId);
      notifyFailure(`Could not save ${op.tx.counterparty || 'transaction'}: ${e.message}`);
    }
    state.outbox.shift();
    persist();
    emit();
  }
  if (changedRules) refresh().catch(() => {});
}

let failureHandler = () => {};
export function onBackgroundFailure(fn) { failureHandler = fn; }
function notifyFailure(msg) { failureHandler(msg); }

function replaceTx(tx) {
  state.transactions = sortNewestFirst(state.transactions.map((t) => (t.id === tx.id ? tx : t)));
}

/**
 * trimLinks: the user agreed that split links which no longer fit the edit are trimmed. Without
 * it, such an edit fails with an error whose message starts with LINKED_ERROR.
 */
export const LINKED_ERROR = 'Linked to split repayments';
export async function updateTx(id, patch, { rememberCategory = false, trimLinks = false } = {}) {
  const queued = state.outbox.find((o) => o.tempId === id);
  if (queued) {
    Object.assign(queued.tx, patch);
    queued.rememberCategory = queued.rememberCategory || rememberCategory;
    replaceTx({ ...state.transactions.find((t) => t.id === id), ...patch });
    persist();
    emit();
    return;
  }
  const before = state.transactions.find((t) => t.id === id);
  replaceTx({ ...before, ...patch, user_edited: true });
  emit();
  try {
    const res = await call('update', { id, patch, rememberCategory, ...(trimLinks ? { trimLinks: true } : {}) });
    replaceTx(res.tx);
    if (res.splitLinks) state.splitLinks = res.splitLinks;
    persist();
    emit();
    if (res.rule) await refresh(); // new rule (and any rows it changed)
    return res;
  } catch (e) {
    replaceTx(before);
    emit();
    throw e;
  }
}

export async function deleteTx(id) {
  const qi = state.outbox.findIndex((o) => o.tempId === id);
  if (qi !== -1) {
    const [op] = state.outbox.splice(qi, 1);
    state.transactions = state.transactions.filter((t) => t.id !== id);
    persist();
    emit();
    return { undo: () => addTx(op.tx, { rememberCategory: op.rememberCategory }) };
  }
  const before = state.transactions.find((t) => t.id === id);
  state.transactions = state.transactions.filter((t) => t.id !== id);
  emit();
  try {
    await call('delete', { id });
    persist();
  } catch (e) {
    state.transactions = sortNewestFirst([...state.transactions, before]);
    emit();
    throw e;
  }
  return {
    undo: async () => {
      const res = await call('undelete', { id });
      state.transactions = sortNewestFirst([...state.transactions, res.tx]);
      persist();
      emit();
    },
  };
}

export async function resolveDuplicate(id, keep) {
  await call('resolveDuplicate', { id, keep });
  await refresh();
}

// ---------- settings ----------

export async function saveCategory(cat) {
  const res = await call('saveCategory', cat);
  state.categories = res.categories;
  if (cat.oldName && cat.oldName !== cat.name) await refresh();
  persist();
  emit();
}

export async function deleteCategory(name, reassignTo) {
  await call('deleteCategory', { name, reassignTo });
  await refresh();
}

/** transfer (optional): { type: 'transfer', to_account } for "this payee is a transfer". */
export async function saveRule(pattern, category, transfer = null) {
  const res = await call('saveRule', { pattern, category, applyToExisting: true, ...(transfer || {}) });
  state.rules = res.rules;
  if (res.applied) await refresh(); else { persist(); emit(); }
  return res;
}

export async function deleteRule(pattern) {
  const res = await call('deleteRule', { pattern });
  state.rules = res.rules;
  persist();
  emit();
}

export async function setConfig(key, value) {
  await call('setConfig', { key, value });
  state.config = { ...state.config, [key]: Number(value) };
  persist();
  emit();
}

export const categoryByName = (name) => state.categories.find((c) => c.name === name);

// ---------- accounts ----------

/** Saves "my real balance is X now". Returns the new anchor (for undo). */
export async function setAnchor(account, currency, balance, note = '') {
  const res = await call('setAnchor', { account, currency, balance, note });
  state.anchors = res.anchors;
  persist();
  emit();
  return res.anchor;
}

export async function deleteAnchor(id) {
  const res = await call('deleteAnchor', { id });
  state.anchors = res.anchors;
  persist();
  emit();
}

export async function saveWallet(currency) {
  const res = await call('saveWallet', { currency });
  state.accounts = res.accounts;
  persist();
  emit();
}

export async function removeWallet(currency) {
  const res = await call('removeWallet', { currency });
  state.accounts = res.accounts;
  persist();
  emit();
}

// ---------- budget ----------

/** Sets the one monthly budget from this month on (0 means no budget). */
export async function setBudget(amount) {
  const res = await call('setBudget', { amount });
  state.budgets = res.budgets;
  persist();
  emit();
}

// ---------- split repayments ----------

let idxMemo = { txs: null, links: null, idx: null };
/** Linked totals for the current data (money.js splitIndex), worked out once per change. */
export function splitIdx() {
  if (idxMemo.txs !== state.transactions || idxMemo.links !== state.splitLinks) {
    idxMemo = { txs: state.transactions, links: state.splitLinks, idx: splitIndex(state.transactions, state.splitLinks) };
  }
  return idxMemo.idx;
}

/** Links (part of) a Split repayment to an expense. Returns the link id. */
export async function linkSplit(repaymentId, expenseId, amount) {
  const res = await call('linkSplit', { repayment_id: repaymentId, expense_id: expenseId, amount });
  state.splitLinks = res.splitLinks;
  persist();
  emit();
  return res.link;
}

/** Removes a link. Returns an undo function that puts it back as it was. */
export async function unlinkSplit(id) {
  const link = state.splitLinks.find((l) => l.id === id);
  const res = await call('unlinkSplit', { id });
  state.splitLinks = res.splitLinks;
  persist();
  emit();
  return async () => {
    const r = await call('restoreSplitLinks', { links: [link] });
    state.splitLinks = r.splitLinks;
    persist();
    emit();
  };
}

// Which account the Home card shows: a wallet key like "Spending|SGD", or "all".
const HOME_ACCOUNT_KEY = 'et.homeAccount';
export const getHomeAccount = () => localStorage.getItem(HOME_ACCOUNT_KEY) || 'Spending|SGD';
export function setHomeAccount(key) { localStorage.setItem(HOME_ACCOUNT_KEY, key); emit(); }
