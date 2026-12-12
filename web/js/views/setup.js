// First-run screen: paste the Apps Script web app URL and your secret once.
// Both are stored only on this phone (localStorage), never in the code.

import { call, saveConnection } from '../api.js';
import { escapeHtml } from '../format.js';

export function renderSetup(view, onConnected) {
  view.innerHTML = `
    <section class="setup">
      <div class="setup-logo" aria-hidden="true"><img src="./icons/icon-192.png" alt="" width="72" height="72"></div>
      <h1>Connect your tracker</h1>
      <p class="hint">Paste the web app URL and the secret from the README setup steps. You only do this once on this phone.</p>
      <form class="editor" novalidate>
        <label class="field"><span>Web app URL</span>
          <input name="url" type="url" inputmode="url" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://script.google.com/macros/s/.../exec"></label>
        <label class="field"><span>Secret</span>
          <input name="secret" type="password" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="40 characters"></label>
        <p class="form-error" data-error hidden></p>
        <button class="btn btn-primary btn-block btn-lg" type="submit">Connect</button>
      </form>
      <p class="hint center"><a href="?mock=1" data-demo>Try it with demo data first</a></p>
    </section>`;
  const form = view.querySelector('form');
  const err = form.querySelector('[data-error]');
  view.querySelector('[data-demo]').addEventListener('click', () => localStorage.setItem('et.mock', '1'));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = form.elements.url.value.trim();
    const secret = form.elements.secret.value.trim();
    const show = (m) => { err.textContent = m; err.hidden = false; };
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(url)) return show('The URL should start with https://script.google.com/macros/s/ and end with /exec.');
    if (secret.length < 20) return show('The secret looks too short. Copy it again from Script Properties.');
    const btn = form.querySelector('button');
    btn.disabled = true;
    btn.textContent = 'Checking...';
    try {
      await call('ping', {}, { url, secret });
      saveConnection(url, secret);
      onConnected();
    } catch (ex) {
      show(ex.unauthorised ? 'That secret was not accepted. Check it and try again.' : `${escapeHtml(ex.message)}`);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Connect';
    }
  });
}
