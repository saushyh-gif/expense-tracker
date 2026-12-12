// Talks to the Apps Script web app. Every call is a POST with a text/plain JSON body:
// a "simple request", so the browser sends no CORS preflight (Apps Script cannot answer one).
// Apps Script replies with a redirect to googleusercontent.com, which fetch follows.

import { mockApi } from './mock.js';

const KEY_URL = 'et.apiUrl';
const KEY_SECRET = 'et.secret';
const TIMEOUT_MS = 25000;

export const isMock = () => new URLSearchParams(location.search).has('mock') || localStorage.getItem('et.mock') === '1';

export function getConnection() {
  return { url: localStorage.getItem(KEY_URL) || '', secret: localStorage.getItem(KEY_SECRET) || '' };
}

export function isConnected() {
  if (isMock()) return true;
  const c = getConnection();
  return Boolean(c.url && c.secret);
}

export function saveConnection(url, secret) {
  localStorage.setItem(KEY_URL, url.trim());
  localStorage.setItem(KEY_SECRET, secret.trim());
}

export function forgetConnection() {
  localStorage.removeItem(KEY_URL);
  localStorage.removeItem(KEY_SECRET);
}

export class ApiError extends Error {
  constructor(message, { offline = false, unauthorised = false } = {}) {
    super(message);
    this.offline = offline;
    this.unauthorised = unauthorised;
  }
}

export async function call(action, payload = {}, conn = getConnection()) {
  if (isMock()) return mockApi(action, payload);
  if (!conn.url || !conn.secret) throw new ApiError('Not connected', { unauthorised: true });
  if (!navigator.onLine) throw new ApiError('You are offline', { offline: true });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let res;
  try {
    res = await fetch(conn.url, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ ...payload, action, secret: conn.secret }),
      redirect: 'follow',
      signal: controller.signal,
    });
  } catch (e) {
    throw new ApiError(e.name === 'AbortError' ? 'The server took too long. Try again.' : 'Could not reach the server', { offline: true });
  } finally {
    clearTimeout(timer);
  }
  let data;
  try {
    data = await res.json();
  } catch {
    throw new ApiError('Unexpected reply from the server. Check the web app URL and that it is deployed for "Anyone".');
  }
  if (!data.ok) {
    if (data.error === 'unauthorised') throw new ApiError('Wrong secret', { unauthorised: true });
    throw new ApiError(data.error || 'Request failed');
  }
  return data;
}
