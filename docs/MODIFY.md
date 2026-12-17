# How to modify the tracker

The tracker is built to be changed. Settings live in Sheet tabs, code is split into small files, and `npm test` tells you if a change broke something. Run it before every `clasp push` or `git push`.

```powershell
npm test
```

## Things you can change without code

| Want to | Do this |
|---|---|
| Add, rename or recolour a category | App: More > Categories > Add, or tap one. Or type a row in the Categories tab (name, type, colour). Its `budget` column is no longer used. Categories still on their original colour are drawn in the checked chart palette (`catColour` in `web/js/charts.js`, colours `--c1` to `--c9` in `web/styles.css`); a colour you pick yourself is used as it is. |
| Set a budget for a category | Same place: the budget field (monthly, SGD). Leave empty for no budget. |
| Change the monthly budget | App: Budget > Change budget (from this month on). Or the Budgets tab: one row per month it changed (`month` as text like 2026-12, `amount`); each month uses the latest row on or before it. Budget months are calendar months. |
| Leave a one-off out of the budget | Open it and switch on "Leave out of budget", or tick `exclude_from_budget` in the Sheet. |
| Keep the extra a friend sent as income | Link what it pays back, then tap "Keep the rest as income" on the repayment (or set `rest_category` in the Sheet to an income category). |
| Always put a payee in a category | Tick "Always use this category" when categorising, or More > Payee rules > Add. Patterns are case-insensitive "contains" matches; wrap in slashes for a regular expression, like `/^GRAB\*/`. Rules run top to bottom in the PayeeRules tab, so drag a row up to give it priority. |
| Map an Apple Pay card to an account | `card_account_map` in Config: one line per card, `card words=Account`, for example `YouTrip=YouTrip`. Accounts are Spending, YouTrip and Savings; other cards go to Spending. |
| Treat a payee as a transfer (not spending) | Inbox > **To Savings**, or open the row and switch it to Transfer, with "Always ..." ticked. Or More > Payee rules > Add and pick "Transfer to or from ...". In the Sheet: PayeeRules row with `type` = transfer and `to_account` = Savings or YouTrip. |
| Make the Summary tab leave transfers out again after editing it by hand | Run `buildSummary` in the editor. It also rebuilds by itself once after an update that changes its formulas (Config `summary_version`). |
| Fix a split link by hand | SplitLinks tab: one row per link (expense_id, repayment_id, amount_sgd). Delete a row to unlink. The app checks that links never add up to more than either row; a hand edit that breaks that is shown capped at S$0.00 share. |
| One payee, different categories for money in and out | In the PayeeRules tab, add two rows with the same pattern and set `direction` to `in` on one and `out` on the other. Blank means both. |
| Import older emails | Run `catchUpEmails(90)` from the editor (the number is how many days to look back; without it, `backfill_days` is used). Already imported emails are skipped. |
| Change how close two captures must be to count as a duplicate | `dup_window_minutes` in Config. |
| Fix an exchange rate | Type a number over the formula in the FX tab's `rate_to_sgd`. Balances pick it up at the next daily snapshot; run `snapshotRates` in the editor to take it now. |
| Correct a balance you entered | Delete its row in the BalanceAnchors tab (or tap Undo right after saving). The balance falls back to the one before it. |
| Show a removed YouTrip wallet again | App: Accounts > + Add wallet, or set `tracked` to TRUE in the Accounts tab. |

Renaming a category in the app also renames it on every transaction and rule. Renaming it directly in the Sheet does not, so prefer the app for renames.

## Add a new email format

Example: you start getting DBS card alerts like "A card transaction of SGD 12.50 was made at SHOP on 14 Dec 13:05 SGT".

1. **Save a sample.** Copy the email text into a new file `tests/fixtures/card-alert.txt`. Mask names and account numbers, then add the header lines like the other fixtures:
   ```
   From: DBS Bank <ibanking.alert@dbs.com>
   Subject: Card Transaction Alert
   Received: 2026-12-14T13:06:00+08:00
   ---
   (the email body)
   ```
2. **Write the test first.** In `tests/parser.test.js`, add a test that parses the fixture and checks amount, datetime, counterparty, direction and account_last4. Run `npm test`; it fails because the format is unknown.
3. **Teach the parser.** In `apps-script/Parser.js`:
   - In `classify_`, add a line that recognises the body, for example `if (/card transaction of/i.test(text)) return 'card';`. Put more specific checks before more general ones.
   - In `parseDbsAlert`, add a branch for `'card'` that fills the same fields as the others. Reuse the helpers: `labelValue_(text, 'To')` for "Label: value" fields, `parseDateTime_` for dates (year inference is built in), `parseAmount_` and `currencyCode_` for money, `last4_` for account numbers, `cleanName_` to drop bracketed suffixes.
   - Set `source` to a new name like `'dbs_card'`, and add a friendly label for it in `SOURCE_LABELS` in `web/js/format.js`.
4. **Run `npm test`** until it passes, then `clasp push`. New emails of that kind are picked up on the next 5-minute run. Old ones already logged as `ignored:unrecognised` are skipped by the normal run; run `catchUpEmails` once after `clasp push` and it retries them.
5. If the new emails come from another sender address, add it to `DBS_SENDERS` at the top of `Parser.js`.

## Add a field (a new column)

Example: a `tags` column.

1. Add `'tags'` to the end of `TX_HEADERS` in `apps-script/Repo.js`.
2. `npm test`, `clasp push`, then run `setupSheet` in the Apps Script editor. It appends the column without touching existing data. (Columns are found by header name, so order never matters.)
3. To edit it from the app, add `'tags'` to `EDITABLE_TX_FIELDS` in `apps-script/Api.js`, publish a new web app version, then add an input for it in `web/js/views/editor.js` (copy the Notes field) and include it in the `data` object built on submit.
4. To show it in exports, add it to `COLUMNS` and the row in `web/js/csv.js`.
5. Bump `VERSION` in `web/sw.js` and `git push`.

If you only want the column in the Sheet (for your own notes), step 1 and 2 are enough, or simply type a new header in the Sheet: unknown columns are left alone.

## Add a category from code (seed list)

New Sheets get the categories in `SEED_CATEGORIES` in `apps-script/Setup.js`. Editing that list only affects new Sheets; for your existing Sheet use the app or the Categories tab.

## Add a screen to the app

1. Create `web/js/views/myscreen.js` exporting `renderMyScreen(view)` that sets `view.innerHTML` and attaches listeners. Read data from `state` in `web/js/store.js`; put any calculation in `web/js/stats.js` so it can be tested.
2. Register it in `ROUTES` in `web/js/app.js`, add a tab link in `web/index.html` if needed, and add the file to `SHELL` in `web/sw.js` (a test fails if you forget).
3. Add tests for new maths in `tests/web.test.js`.

## Add an API action

1. Write `function apiMyAction_(body) { ... return { ... }; }` in `apps-script/Api.js` (or a new file).
2. Add it to the map in `apiActions_()`. If it only reads, add its name to `READ_ONLY_ACTIONS` so it skips the lock.
3. Test it in `tests/api.test.js` with `api('myAction', {...})`.
4. `clasp push`, then publish a new web app version (Deploy > Manage deployments > New version).

## Change how often emails are checked

In `apps-script/Triggers.js`, `everyMinutes(5)` can be 1, 5, 10, 15 or 30. Push, then run `installTriggers` again (it replaces the old trigger).

## Rules worth keeping

- Keep `Parser.js`, `Dedupe.js`, `Rules.js`, `Time.js` free of Google services so they stay testable.
- Apps Script loads files one at a time, so never use a function from another file at the top level of a file (only inside functions). A test checks this.
- Never overwrite a row whose `user_edited` is TRUE from automated code.
- No em dashes in docs, comments or UI text (a test checks this too).
