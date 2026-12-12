// Repo hygiene checks: style rules from the brief and basic secret safety.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const SKIP_DIRS = new Set(['.git', 'node_modules']);
const TEXT_EXT = new Set(['.js', '.json', '.md', '.html', '.css', '.txt', '.webmanifest', '.yml', '.yaml', '.ps1', '.example', '']);

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (TEXT_EXT.has(path.extname(entry.name))) out.push(full);
  }
  return out;
}

test('no em dashes anywhere in the repo', () => {
  const EM_DASH = String.fromCharCode(0x2014);
  const offenders = walk(ROOT).filter((f) => fs.readFileSync(f, 'utf8').includes(EM_DASH));
  assert.deepEqual(offenders.map((f) => path.relative(ROOT, f)), []);
});

test('clasp login and project files are git-ignored', () => {
  const ignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
  assert.match(ignore, /^\.clasp\.json$/m);
  assert.match(ignore, /\.clasprc\.json/);
});

test('manifest requests only the minimum scopes', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'apps-script', 'appsscript.json'), 'utf8'));
  assert.deepEqual(manifest.oauthScopes.sort(), [
    'https://www.googleapis.com/auth/gmail.readonly',
    'https://www.googleapis.com/auth/script.scriptapp',
    'https://www.googleapis.com/auth/spreadsheets.currentonly',
  ]);
  assert.equal(manifest.timeZone, 'Asia/Singapore');
});

test('no hard-coded API secret or Apps Script deployment URL in source', () => {
  const offenders = walk(ROOT).filter((f) => {
    if (f.includes(`${path.sep}tests${path.sep}`)) return false;
    const text = fs.readFileSync(f, 'utf8');
    return /script\.google\.com\/macros\/s\/AKfy[A-Za-z0-9_-]{20,}/.test(text);
  });
  assert.deepEqual(offenders.map((f) => path.relative(ROOT, f)), []);
});
