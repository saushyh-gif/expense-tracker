# End-to-end checklist

Tick these off after setup. Each line says what to do and what you should see.

## 1. Code and tests

- [ ] `npm test` ends with `fail 0`.
- [ ] `git status` does not list `.clasp.json` or `.clasprc.json`.

## 2. Sheet and script

- [ ] The Sheet has tabs Transactions, Categories, PayeeRules, Config, FX, ProcessedMessages, Summary.
- [ ] Apps Script editor > **Triggers** (clock icon) shows one trigger: `ingestEmails`, time-based, every 5 minutes.
- [ ] **Project Settings > Script Properties** has `API_SECRET`.
- [ ] `scripts\smoke-test.ps1` prints three green OK lines.

## 3. A real DBS email reaches the Sheet within 5 minutes

- [ ] Make a small real transaction that sends a DBS alert: a NETS Scan & Pay, or a PayNow of S$0.01 to a friend.
- [ ] Note the time. Within 5 minutes of the email arriving, a new row is in the Transactions tab with the right amount, date and time (SGT), payee, `source` (`dbs_nets` or `dbs_paynow_out`), and the last 4 digits of the account.
- [ ] ProcessedMessages has a row for that email with result `added`.
- [ ] If the payee is new, its `category` is empty (yellow row) and it shows in the app's **Inbox**.

## 4. It shows in the app

- [ ] Open the app from the home-screen icon. Pull down to refresh. The transaction is on **Home** under Recent and on **Transactions**.
- [ ] The **Inbox** badge counts it if it has no category.

## 5. An edit in the app survives the next ingestion run

- [ ] In the app, open that transaction, change the category to **Food** and type a note "test", **Save changes**.
- [ ] In the Sheet, the row now has category Food, note "test", and `user_edited` = TRUE.
- [ ] Force a run: Apps Script editor > `ingestEmails` > **Run** (or wait 5 minutes).
- [ ] Refresh the Sheet and the app: category and note are unchanged, and there is still only one row for that transaction.
- [ ] To prove duplicates are blocked: in ProcessedMessages, delete the row for that email, run `ingestEmails` again. The result for the email is now `duplicate` and no new row appears.

## 6. Manual entry, both ways

- [ ] In the app, tap **+**, add `4.50` Chicken rice, Food. It appears at once and in the Sheet after a few seconds.
- [ ] In the Sheet, type a new row with only date, amount `3`, counterparty `Bubble tea`, category `Food`. Within seconds it gets an `id`, `currency` SGD, `direction` out. Pull to refresh in the app: it is there.
- [ ] Turn on Airplane Mode, add a transaction in the app: it shows "Not synced". Turn Airplane Mode off and reopen the app: the badge goes away and the row is in the Sheet.

## 7. Apple Pay and duplicates

- [ ] Pay something small with Apple Pay. Within seconds it is in the Sheet with `source` apple_pay and the card name in notes, and Executions shows a `doPost` whose log line says `"action":"wallet"`. If not, follow the Troubleshooting section in [SHORTCUT.md](SHORTCUT.md).
- [ ] Add the same purchase by hand in the app (same amount, similar name, within 10 minutes). The Inbox shows "Possible duplicate". Pick **Same purchase, keep the first**: one of the two is marked deleted, and totals count it once.
- [ ] (If you have YouTrip) A foreign spend shows the original currency, then the SGD amount within 5 minutes.

## 8. Allowance and Summary

- [ ] Settings > Allowance: set your monthly allowance. Home shows allowance left, days left and a daily amount.
- [ ] Give a category a budget. Home shows it as a bar with "left" or "Over by".
- [ ] The Summary tab shows this month's spending per category, matching Home (Home uses your allowance period; Summary uses calendar months).

## 9. Delete and undo

- [ ] Swipe left on a transaction, tap Delete, then **Undo**. It comes back.
- [ ] Delete one without undoing: in the Sheet it is greyed and struck through, with `deleted` = TRUE. It is not removed.

## 10. Security

- [ ] In the smoke test, the wrong secret was rejected (step 1 of the script).
- [ ] The Shortcut works; the secret is not in the GitHub repo (search the repo on github.com for a few characters of it: no results).
