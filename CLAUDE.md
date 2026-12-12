# CLAUDE.md

Personal expense tracker: Google Sheet as database, Apps Script (clasp) for Gmail ingestion and a JSON API, static PWA in `web/` on GitHub Pages, iPhone Shortcut for Apple Pay. See README.md for setup and docs/MODIFY.md for change recipes.

## Commands

- `npm test`: all tests (node:test). Must pass before any push.
- `npm run serve`: local preview of `web/` at http://localhost:5173/?mock=1 (demo data, no backend).
- `npm run icons`: regenerate PNG icons.
- `clasp push`: upload `apps-script/` (needs `.clasp.json`, git-ignored). Web API changes also need a new deployment version.
- Node: this PC has an old system Node 16 on PATH; Node 26 comes from fnm via the PowerShell profile (`fnm env --shell powershell | Out-String | Invoke-Expression`).

## Architecture rules

- Apps Script files share one global scope and load one by one: no top-level references to functions from other files (build maps lazily, see `apiActions_()`). Tests load every file in a `vm` context with fakes (`tests/helpers/gas.js`).
- Pure modules (Parser, Dedupe, Rules, Time, Wallet's parseWalletAmount) must not touch Google services.
- Sheet columns are always addressed by header name (`Repo.js`). New fields: append to `TX_HEADERS`, rerun `setupSheet`.
- Never overwrite rows with `user_edited` TRUE from automated code; ingestion never updates existing rows at all.
- All datetimes are ISO strings with `+08:00` in the API; the Sheet stores real dates in the spreadsheet's Asia/Singapore timezone.
- All API calls are POST with a text/plain JSON body containing the secret.
- Web app uses relative URLs only; every file in `web/js` must be listed in `web/sw.js` SHELL; bump `VERSION` there on web changes.
- No em dashes anywhere (tested). No secrets or deployment URLs in the repo (tested).
