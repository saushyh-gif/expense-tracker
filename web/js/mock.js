// Demo mode (open the app with ?mock=1). Fake data kept in this browser only,
// so you can try every screen without connecting to your Sheet.

import { transferPatch, splitIndex, unlinkedOf, unrepaidOf, isSplitRepayment, isSplitExpense, sgdValue } from './money.js';

const KEY = 'et.mockdb';
const p2 = (n) => String(n).padStart(2, '0');

function isoDaysAgo(days, hh, mm) {
  const d = new Date(Date.now() + 8 * 3600e3 - days * 86400e3);
  return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}T${p2(hh)}:${p2(mm)}:00+08:00`;
}

function seed() {
  const categories = [
    ['Food', 'expense', '#F97316', 250], ['Grab', 'expense', '#0f9d9a', ''], ['Transport', 'expense', '#3B82F6', 80], ['Groceries', 'expense', '#22C55E', ''],
    ['Shopping', 'expense', '#EC4899', 100], ['Entertainment', 'expense', '#A855F7', ''], ['Subscriptions', 'expense', '#6366F1', 20],
    ['Travel', 'expense', '#14B8A6', ''], ['Tuition income', 'income', '#16A34A', ''], ['Allowance', 'income', '#0EA5E9', ''],
    ['Friends', 'both', '#F59E0B', ''], ['Split', 'income', '#D97706', ''], ['Other', 'both', '#6B7280', ''],
  ].map(([name, type, colour, budget]) => ({ name, type, colour, budget }));
  let n = 0;
  const tx = (days, hh, mm, amount, direction, counterparty, category, source, extra = {}) => ({
    id: `tx_demo${++n}`, datetime: isoDaysAgo(days, hh, mm), amount, currency: 'SGD', direction, counterparty, category, source,
    account_last4: '0000', ref: '', dedupe_key: '', notes: '', user_edited: false, deleted: false, created_at: '', updated_at: '',
    amount_sgd: amount, dup_of: '', type: direction === 'in' ? 'income' : 'expense', account: 'Spending', wallet_currency: extra.currency || 'SGD',
    to_account: '', to_currency: '', to_amount: '', exclude_from_budget: false, rest_category: '', ...extra,
  });
  const transactions = [
    tx(0, 12, 41, 4.5, 'out', 'KOPI CORNER', 'Food', 'dbs_nets'),
    tx(0, 8, 5, 1.99, 'out', 'SBS TRANSIT', 'Transport', 'apple_pay'),
    tx(1, 19, 30, 23.4, 'out', 'FAIRPRICE FINEST', 'Groceries', 'apple_pay'),
    tx(1, 13, 2, 12.9, 'out', 'A&W RESTAURANT', 'Food', 'manual'),
    tx(1, 13, 5, 12.9, 'out', 'A&W', '', 'apple_pay', { dup_of: 'tx_demo4' }),
    tx(2, 16, 1, 120, 'in', 'TUITION PARENT', 'Tuition income', 'dbs_paynow_in'),
    tx(2, 20, 6, 19.2, 'out', 'JOHN TAN', '', 'dbs_paynow_out'),
    tx(3, 2, 54, 0.3, 'out', 'PRINT HUB', '', 'dbs_nets'),
    tx(2, 22, 10, 100, 'out', 'TRANSFER TO 5879', '', 'dbs_fast_out'),
    // Splits: one dinner fully repaid by three friends, one partly repaid, one repayment waiting.
    tx(3, 19, 30, 84, 'out', 'DIN TAI FUNG', 'Food', 'apple_pay'),
    tx(3, 21, 2, 21, 'in', 'ALICE LIM', 'Split', 'dbs_paynow_in'),
    tx(3, 21, 9, 21, 'in', 'BEN TEO', 'Split', 'dbs_paynow_in'),
    tx(4, 8, 40, 21, 'in', 'CHLOE WONG', 'Split', 'dbs_paynow_in'),
    tx(9, 20, 0, 120, 'out', 'HAIDILAO', 'Food', 'apple_pay'),
    tx(8, 22, 0, 30, 'in', 'DAN KOH', 'Split', 'dbs_paynow_in'),
    tx(1, 9, 15, 25, 'in', 'ERIC NG', 'Split', 'dbs_paynow_in'),
    // A one-off left out of the budget.
    tx(5, 10, 0, 189, 'out', 'SCOOT', 'Travel', 'apple_pay', { exclude_from_budget: true }),
    tx(6, 9, 30, 50, 'out', 'YouTrip top-up', '', 'manual', { type: 'transfer', to_account: 'YouTrip', to_currency: 'SGD', to_amount: 50 }),
    tx(4, 11, 0, 1200, 'out', 'LAWSON', 'Travel', 'apple_pay', { currency: 'JPY', amount_sgd: 10.68, notes: 'Card: YouTrip', account: 'YouTrip' }),
    tx(5, 21, 15, 15.98, 'out', 'SPOTIFY', 'Subscriptions', 'manual'),
    tx(6, 9, 0, 300, 'in', 'MUM', 'Allowance', 'dbs_paynow_in'),
    tx(8, 18, 45, 59.9, 'out', 'UNIQLO', 'Shopping', 'apple_pay'),
    tx(33, 12, 0, 6.2, 'out', 'CHICKEN RICE', 'Food', 'manual'),
    tx(34, 18, 0, 45, 'out', 'GOLDEN VILLAGE', 'Entertainment', 'apple_pay'),
    tx(36, 9, 0, 300, 'in', 'MUM', 'Allowance', 'dbs_paynow_in'),
    tx(2, 23, 40, 14.6, 'out', 'GRAB', 'Grab', 'apple_pay'),
    tx(12, 8, 20, 9.8, 'out', 'GRAB', 'Grab', 'apple_pay'),
    tx(40, 13, 0, 38.5, 'out', 'FAIRPRICE', 'Groceries', 'apple_pay'),
    tx(52, 19, 0, 64, 'out', 'UNIQLO', 'Shopping', 'apple_pay'),
    tx(66, 9, 0, 300, 'in', 'MUM', 'Allowance', 'dbs_paynow_in'),
    tx(70, 12, 30, 142.3, 'out', 'COLD STORAGE', 'Groceries', 'apple_pay'),
    tx(85, 20, 0, 88, 'out', 'JUMBO SEAFOOD', 'Food', 'apple_pay'),
    tx(96, 9, 0, 300, 'in', 'MUM', 'Allowance', 'dbs_paynow_in'),
    tx(100, 18, 0, 210, 'out', 'COURTS', 'Shopping', 'apple_pay'),
    tx(126, 9, 0, 300, 'in', 'MUM', 'Allowance', 'dbs_paynow_in'),
    tx(130, 12, 0, 96.4, 'out', 'KOPITIAM', 'Food', 'manual'),
    tx(150, 16, 0, 120, 'in', 'TUITION PARENT', 'Tuition income', 'dbs_paynow_in'),
  ];
  const idOf = (name) => transactions.find((t) => t.counterparty === name).id;
  const splitLinks = [['DIN TAI FUNG', 'ALICE LIM', 21], ['DIN TAI FUNG', 'BEN TEO', 21], ['DIN TAI FUNG', 'CHLOE WONG', 21], ['HAIDILAO', 'DAN KOH', 30]]
    .map(([e, r, a], i) => ({ id: `sl_demo${i + 1}`, expense_id: idOf(e), repayment_id: idOf(r), amount_sgd: a, created_at: isoDaysAgo(3, 22, i) }));
  return {
    transactions,
    splitLinks,
    budgets: [{ month: isoDaysAgo(40, 12, 0).slice(0, 7), amount: 600 }],
    categories,
    rules: [{ pattern: 'KOPI CORNER', category: 'Food' }, { pattern: 'SBS TRANSIT', category: 'Transport' }],
    config: { monthly_allowance: 600, allowance_reset_day: 1, last_ingest_at: isoDaysAgo(0, 12, 45), rates_as_of: isoDaysAgo(0, 8, 0) },
    ...seedAccounts(),
  };
}

// v2 demo accounts. Added to older demo data too, so a saved demo keeps working.
function seedAccounts() {
  return {
    accounts: [['Spending', 'SGD', true, 1], ['YouTrip', 'SGD', true, 2], ['YouTrip', 'JPY', true, 3], ['YouTrip', 'USD', true, 4], ['Savings', 'SGD', false, 5]]
      .map(([account, currency, tracked, sort]) => ({ account, currency, tracked, sort })),
    anchors: [
      { id: 'an_demo1', account: 'Spending', currency: 'SGD', balance: 842.5, datetime: isoDaysAgo(7, 9, 0), note: '' },
      { id: 'an_demo2', account: 'YouTrip', currency: 'JPY', balance: 15000, datetime: isoDaysAgo(5, 10, 0), note: 'Before Tokyo' },
    ],
    rates: { JPY: 0.0089, USD: 1.3412, EUR: 1.4105 },
  };
}

function load() {
  let db;
  try { db = JSON.parse(localStorage.getItem(KEY)) || seed(); } catch { db = seed(); }
  if (!db.accounts) Object.assign(db, seedAccounts());
  if (!db.splitLinks) db.splitLinks = [];
  if (!db.budgets) db.budgets = [{ month: isoDaysAgo(40, 12, 0).slice(0, 7), amount: 600 }];
  return db;
}
function save(db) { localStorage.setItem(KEY, JSON.stringify(db)); }
const norm = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').replace(/\b(PTE|LTD|SG|SINGAPORE)\b/g, '').replace(/\s+/g, ' ').trim();

export async function mockApi(action, p) {
  await new Promise((r) => setTimeout(r, 250));
  const db = load();
  const find = (id) => db.transactions.find((t) => t.id === id) || fail('Not found');
  const now = isoDaysAgo(0, new Date().getHours(), new Date().getMinutes());
  let out = {};
  switch (action) {
    case 'ping': out = { time: now }; break;
    case 'bootstrap':
      out = { transactions: db.transactions.filter((t) => !t.deleted).sort((a, b) => (a.datetime < b.datetime ? 1 : -1)), categories: db.categories, rules: db.rules, config: db.config, accounts: db.accounts, anchors: db.anchors, rates: db.rates, splitLinks: db.splitLinks, budgets: db.budgets || [], serverTime: now };
      break;
    case 'setAnchor': {
      const a = { id: `an_m${Date.now()}`, account: p.account, currency: p.currency, balance: Math.round(Number(p.balance) * 100) / 100, datetime: now, note: p.note || '' };
      if (!isFinite(a.balance)) fail('Balance must be a number');
      db.anchors.push(a);
      out = { anchor: a, anchors: db.anchors };
      break;
    }
    case 'linkSplit': {
      const idx = splitIndex(db.transactions, db.splitLinks.filter((l) => !(l.repayment_id === p.repayment_id && l.expense_id === p.expense_id)));
      const rep = find(p.repayment_id);
      const exp = find(p.expense_id);
      if (!isSplitRepayment(rep)) fail('Only money in with the Split category can be linked as a repayment');
      if (!isSplitExpense(exp)) fail('A repayment can only be linked to an expense');
      const amount = Math.round(Number(p.amount) * 100) / 100;
      if (!(amount > 0)) fail('Enter an amount above 0');
      if (amount > unlinkedOf(rep, idx) + 0.001) fail(`Only S$${unlinkedOf(rep, idx).toFixed(2)} of this repayment is left to link`);
      if (amount > unrepaidOf(exp, idx) + 0.001) fail(`Only S$${unrepaidOf(exp, idx).toFixed(2)} of this expense is not repaid yet`);
      let link = db.splitLinks.find((l) => l.repayment_id === rep.id && l.expense_id === exp.id);
      if (link) link.amount_sgd = amount;
      else { link = { id: `sl_m${Date.now()}`, expense_id: exp.id, repayment_id: rep.id, amount_sgd: amount, created_at: now }; db.splitLinks.push(link); }
      out = { link: { id: link.id }, splitLinks: db.splitLinks };
      break;
    }
    case 'unlinkSplit': {
      const ids = p.ids || [p.id];
      db.splitLinks = db.splitLinks.filter((l) => !ids.includes(l.id));
      out = { splitLinks: db.splitLinks };
      break;
    }
    case 'restoreSplitLinks': {
      for (const l of p.links || []) {
        const have = db.splitLinks.find((x) => x.id === l.id);
        if (have) have.amount_sgd = l.amount_sgd; else db.splitLinks.push({ ...l });
      }
      out = { splitLinks: db.splitLinks };
      break;
    }
    case 'setBudget': {
      const month = isoDaysAgo(0, 12, 0).slice(0, 7);
      const amount = Math.round(Number(p.amount) * 100) / 100;
      if (!(amount >= 0)) fail('Budget must be 0 or more');
      db.budgets = (db.budgets || []).filter((b) => b.month !== month).concat([{ month, amount }]).sort((a, b) => (a.month < b.month ? -1 : 1));
      out = { budgets: db.budgets };
      break;
    }
    case 'deleteAnchor': db.anchors = db.anchors.filter((a) => a.id !== p.id); out = { anchors: db.anchors }; break;
    case 'saveWallet': {
      const w = db.accounts.find((a) => a.account === 'YouTrip' && a.currency === p.currency);
      if (w) w.tracked = true; else db.accounts.push({ account: 'YouTrip', currency: p.currency, tracked: true, sort: db.accounts.length + 1 });
      out = { accounts: db.accounts };
      break;
    }
    case 'removeWallet': {
      if (p.currency === 'SGD') fail('The YouTrip SGD wallet cannot be removed');
      const w = db.accounts.find((a) => a.account === 'YouTrip' && a.currency === p.currency) || fail('Not found');
      w.tracked = false;
      out = { accounts: db.accounts };
      break;
    }
    case 'add': {
      const t = { id: `tx_m${Date.now()}`, currency: 'SGD', category: '', notes: '', source: 'manual', user_edited: true, deleted: false, dup_of: '', account: 'Spending', exclude_from_budget: false, ...p.tx };
      t.type = t.type || (t.direction === 'in' ? 'income' : 'expense');
      t.wallet_currency = t.wallet_currency || t.currency;
      t.amount = Math.abs(Number(t.amount));
      t.amount_sgd = t.currency === 'SGD' ? t.amount : '';
      db.transactions.push(t);
      out = { tx: t, rule: remember(db, p, t) };
      break;
    }
    case 'update': {
      const t = find(p.id);
      const before = { ...t };
      Object.assign(t, p.patch, { user_edited: true });
      t.amount = Math.abs(Number(t.amount));
      if (t.type === 'transfer') { t.category = ''; if (t.to_amount === '' || t.to_amount === undefined) t.to_amount = t.amount; }
      else { t.to_account = ''; t.to_currency = ''; t.to_amount = ''; t.direction = t.type === 'income' ? 'in' : 'out'; }
      if (!(t.type === 'income' && t.category === 'Split')) t.rest_category = '';
      if (t.currency === 'SGD') t.amount_sgd = t.amount;
      // Split links must still fit (the demo removes them all when trimming).
      const mine = db.splitLinks.filter((l) => l.expense_id === t.id || l.repayment_id === t.id);
      if (mine.length) {
        const total = mine.reduce((s, l) => s + l.amount_sgd, 0);
        const role = mine.every((l) => (l.expense_id === t.id ? isSplitExpense(t) : isSplitRepayment(t)));
        if (!role || total > (sgdValue(t) ?? Infinity) + 0.001) {
          if (!p.trimLinks) { Object.assign(t, before); fail(`Linked to split repayments (S$${total.toFixed(2)}). ${role ? 'The new amount is less than that.' : 'Changing this removes the links.'}`); }
          db.splitLinks = db.splitLinks.filter((l) => !mine.includes(l));
          out.removedLinks = mine;
          out.splitLinks = db.splitLinks;
        }
      }
      out = { ...out, tx: t, rule: remember(db, p, t) };
      break;
    }
    case 'delete': case 'undelete': out = { tx: Object.assign(find(p.id), { deleted: action === 'delete' }) }; break;
    case 'resolveDuplicate': {
      const t = find(p.id);
      const other = db.transactions.find((x) => x.id === t.dup_of);
      if (p.keep === 'both' || !other) t.dup_of = '';
      else if (p.keep === 'other') { t.deleted = true; t.dup_of = ''; }
      else { other.deleted = true; t.dup_of = ''; if (!t.category) t.category = other.category; }
      break;
    }
    case 'saveCategory': {
      const existing = db.categories.find((c) => c.name === (p.oldName || p.name));
      const vals = { name: p.name, type: p.type, colour: p.colour, budget: p.budget === '' ? '' : Number(p.budget) };
      if (existing) {
        if (p.oldName && p.oldName !== p.name) db.transactions.forEach((t) => { if (t.category === p.oldName) t.category = p.name; });
        Object.assign(existing, vals);
      } else db.categories.push(vals);
      out = { categories: db.categories };
      break;
    }
    case 'deleteCategory':
      db.transactions.forEach((t) => { if (t.category === p.name) t.category = p.reassignTo || ''; });
      db.categories = db.categories.filter((c) => c.name !== p.name);
      db.rules = db.rules.filter((r) => r.category !== p.name);
      out = { categories: db.categories, rules: db.rules };
      break;
    case 'saveRule': out = { rules: db.rules, applied: saveRule(db, p.pattern, p.category, p.type === 'transfer' ? p.to_account : '') }; break;
    case 'deleteRule': db.rules = db.rules.filter((r) => r.pattern !== p.pattern); out = { rules: db.rules }; break;
    case 'setConfig': db.config[p.key] = Number(p.value); out = { key: p.key, value: Number(p.value) }; break;
    default: fail('unknown_action');
  }
  save(db);
  return { ok: true, ...out };
}

function saveRule(db, pattern, category, transferTo = '') {
  const key = norm(pattern);
  const existing = db.rules.find((r) => norm(r.pattern) === key && !r.direction);
  const vals = transferTo ? { category: '', type: 'transfer', to_account: transferTo } : { category, type: '', to_account: '' };
  if (existing) Object.assign(existing, vals); else db.rules.push({ pattern: key || pattern, ...vals });
  let applied = 0;
  db.transactions.forEach((t) => {
    if (t.category || t.deleted || t.type === 'transfer' || !norm(t.counterparty).includes(key)) return;
    if (transferTo) Object.assign(t, transferPatch(t, transferTo)); else t.category = category;
    applied++;
  });
  return applied;
}

function remember(db, p, t) {
  if (!p.rememberCategory || !t.counterparty) return null;
  const pattern = norm(t.counterparty);
  if (t.type === 'transfer') {
    const other = t.direction === 'in' ? t.account : t.to_account;
    const own = t.direction === 'in' ? t.to_account : t.account;
    if (own !== 'Spending') return null;
    return { pattern, type: 'transfer', to_account: other, applied: saveRule(db, pattern, '', other) };
  }
  if (!t.category) return null;
  return { pattern, category: t.category, applied: saveRule(db, pattern, t.category) };
}

function fail(msg) { throw new Error(msg); }

export function resetMockData() { localStorage.removeItem(KEY); }
