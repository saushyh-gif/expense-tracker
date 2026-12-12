// Small UI building blocks: toast with undo, bottom sheet, confirm dialog.

import { escapeHtml } from './format.js';

let toastTimer = null;

/** toast('Saved') or toast('Deleted', { action: 'Undo', onAction }) */
export function toast(message, { action, onAction, error = false, ms = 4000 } = {}) {
  const el = document.getElementById('toast');
  el.className = `toast${error ? ' toast-error' : ''}`;
  el.innerHTML = `<span>${escapeHtml(message)}</span>${action ? `<button type="button" class="toast-action">${escapeHtml(action)}</button>` : ''}`;
  el.hidden = false;
  clearTimeout(toastTimer);
  if (action) {
    el.querySelector('.toast-action').onclick = () => { el.hidden = true; onAction && onAction(); };
  }
  toastTimer = setTimeout(() => { el.hidden = true; }, action ? Math.max(ms, 6000) : ms);
}

export function errorToast(e) {
  toast(e && e.message ? e.message : String(e), { error: true, ms: 6000 });
}

/**
 * Opens a bottom sheet. Returns { el, close }. onClose runs after it closes.
 * The sheet closes on backdrop tap, the Close button or Escape.
 */
export function openSheet({ title, body, onClose, wide = false }) {
  const root = document.getElementById('sheet-root');
  const wrap = document.createElement('div');
  wrap.className = 'sheet-wrap';
  wrap.innerHTML = `
    <div class="sheet-backdrop" data-close></div>
    <section class="sheet${wide ? ' sheet-wide' : ''}" role="dialog" aria-modal="true" aria-label="${escapeHtml(title)}">
      <header class="sheet-head">
        <button type="button" class="link-btn" data-close>Cancel</button>
        <h2>${escapeHtml(title)}</h2>
        <span class="sheet-head-spacer"></span>
      </header>
      <div class="sheet-body">${body}</div>
    </section>`;
  root.appendChild(wrap);
  document.body.classList.add('sheet-open');
  requestAnimationFrame(() => wrap.classList.add('open'));

  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  wrap.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', () => close()));

  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey);
    wrap.classList.remove('open');
    if (document.activeElement) document.activeElement.blur();
    setTimeout(() => {
      wrap.remove();
      if (!root.children.length) document.body.classList.remove('sheet-open');
      onClose && onClose();
    }, 200);
  }
  return { el: wrap.querySelector('.sheet'), close };
}

/** Promise<boolean>. Uses a sheet instead of window.confirm so it looks right in the app. */
export function confirmSheet({ title, message, confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    let answered = false;
    const { el, close } = openSheet({
      title,
      body: `<p class="confirm-msg">${escapeHtml(message)}</p>
        <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'} btn-block" data-yes>${escapeHtml(confirmLabel)}</button>`,
      onClose: () => { if (!answered) resolve(false); },
    });
    el.querySelector('[data-yes]').onclick = () => { answered = true; resolve(true); close(); };
  });
}

/** Runs an async action while a button shows it is busy. */
export async function withBusy(button, fn) {
  const label = button.textContent;
  button.disabled = true;
  button.classList.add('busy');
  try {
    return await fn();
  } finally {
    button.disabled = false;
    button.classList.remove('busy');
    button.textContent = label;
  }
}

export function categoryOptions(categories, selected, { includeBlank = true, blankLabel = 'Needs categorising' } = {}) {
  return (includeBlank ? `<option value="">${escapeHtml(blankLabel)}</option>` : '') +
    categories.map((c) => `<option value="${escapeHtml(c.name)}"${c.name === selected ? ' selected' : ''}>${escapeHtml(c.name)}</option>`).join('');
}
