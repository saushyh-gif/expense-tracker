# End-to-end checklist (v2)

Tick these off on your phone. Each line says what to do and what you should see. Sections 1 to 3 check the setup; 4 to 10 are the v2 run-through, where balances, transfers, splits, the budget and the charts all move together.

Small amounts are fine. Anything you add here can be deleted afterwards (swipe left, Delete).

## 1. Code and server

- [ ] `npm test` ends with `fail 0`.
- [ ] `git status` does not list `.clasp.json` or `.clasprc.json`.
- [ ] `powershell -ExecutionPolicy Bypass -File scripts\smoke-test.ps1` prints four green OK lines. The fourth lists your accounts, budget rows and split links, which proves the v2 API is live.
- [ ] Apps Script editor > **Triggers** shows `ingestEmails`, time-based, every 5 minutes. (The exchange rate snapshot runs inside it once a day, so there is no second trigger.)

## 2. The Sheet

- [ ] Tabs: Transactions, Categories, PayeeRules, Config, FX, ProcessedMessages, Summary, Accounts, BalanceAnchors, Budgets, SplitLinks.
- [ ] Transactions ends with the v2 columns `type`, `account`, `wallet_currency`, `to_account`, `to_currency`, `to_amount`, `exclude_from_budget`, `rest_category`, with dropdowns on `type` and `account`.
- [ ] Config `last_backup` links to the copy made before the migration.
- [ ] Summary has a row per category, Total spent, Total income, then Monthly budget, Not in budget (one-offs) and Budget left.

## 3. The app

- [ ] Close the app fully and open it from the home-screen icon. The tabs are Home, Transactions, Accounts, Budget and More.
- [ ] After More > Disconnect and connecting again, you see grey placeholders for a moment, then your data.
- [ ] Turn on Airplane Mode and reopen the app: it still opens with your last synced data and an "Offline" banner. Add a transaction: it shows "Not synced". Turn Airplane Mode off: it syncs and the label goes away.

## 4. Set a balance, add an expense, watch everything change

- [ ] Note your real DBS balance from your banking app. Accounts > Spending > **Update balance**: enter it. The card shows the balance and how far off the app was.
- [ ] Write down four numbers: the Spending balance on Home, Budget left, the donut total, and Cash flow "Out".
- [ ] Tap **+**: Expense, S$5.00, payee "Checklist coffee", category Food, account Spending. Save.
- [ ] All four moved by S$5.00: the balance down, Budget left down, the donut total and the Food slice up, Cash flow Out up.

## 5. Transfer to a YouTrip wallet

- [ ] Tap **+**, switch to **Transfer**: from Spending to YouTrip (the JPY wallet if you have one), S$10.00. If the currencies differ, enter the amount that arrived.
- [ ] Spending goes down S$10 and the YouTrip wallet goes up by what arrived. Budget, donut and Cash flow do not change: moving your own money is not spending.
- [ ] Transactions > All types > **Transfers** lists it as "Spending → YouTrip".

## 6. A shared meal, two repayments

- [ ] Add an expense: S$30.00, "Checklist dinner", Food.
- [ ] Add an income of S$10.00 with category **Split** (or use a real PayNow from a friend). After you save, the linking sheet opens: pick "Checklist dinner" and link S$10. Do the same for a second S$10 repayment. (If you skip, the Home strip shows "to link" until you do it from the Inbox.)
- [ ] The dinner row shows "-S$10.00 of S$30.00" with "Split, S$20 back" and a progress bar.
- [ ] Your share dropped everywhere: the Food slice, Budget spent and Cash flow Out each count S$10 for the dinner, not S$30.
- [ ] Cash flow In did not go up by S$20: linked repayments are not income.
- [ ] Accounts: Spending is still right, because the full S$30 left and the full S$20 arrived.
- [ ] Change the dinner amount to S$15: the app asks before trimming the links. Cancel keeps everything as it was.

## 7. Edit, delete and undo

- [ ] Edit "Checklist coffee" to S$6.00: balance, Budget left, donut and Cash flow all follow.
- [ ] Swipe left on it, Delete, then **Undo**: it comes back, and every number with it.
- [ ] Delete one of the dinner repayments: the dinner now shows S$10 back and your share is S$20. Undo restores the link.
- [ ] Your real "GUAN SOK NEE" S$100 (linked S$95.20): tap **Keep the rest as income**, pick Allowance. It leaves Needs linking, the row shows "Linked, rest Allowance", and the Summary's Allowance row for December goes up by S$4.80 while the Split row does not.

## 8. Budget

- [ ] Budget > **Set a budget** (or Change budget): enter your monthly amount. The circle shows what is left in colour (green over half, yellow 20 to 50%, red under 20%), with days left and a daily amount.
- [ ] Open an expense and switch on **Leave out of budget**: Budget left goes up, and the Budget screen lists it under "Not in budget this month" with **Count it in the budget**.
- [ ] The previous month (‹) keeps its own budget after you change this month's.

## 9. Real money: email and Apple Pay

- [ ] Make a small NETS or PayNow payment that sends a DBS alert. Within 5 minutes it is in the Sheet and in the app (pull down to refresh), account Spending.
- [ ] Edit it in the app (category and a note). After the next email check (or run `ingestEmails` in the editor) your edit is unchanged and there is still one row.
- [ ] Pay something small with Apple Pay on your DBS card: within seconds it is in the app under **Spending**.
- [ ] (If you use YouTrip) A foreign-currency Apple Pay payment lands in the matching YouTrip wallet, and its SGD amount fills in within 5 minutes.
- [ ] If the same purchase also arrives by email, the Inbox shows "Possible duplicate". Keep one: totals count it once.

## 10. Summary tab

- [ ] After step 6, the Summary's Food cell for this month counts your share of the dinner (it subtracts the linked S$20), and the Split income row leaves the linked repayments out.
- [ ] Budget left in the Summary matches the Budget screen for this month.

## 11. Clean up

- [ ] Delete the checklist rows (coffee, transfer, dinner, repayments) if they were not real.
- [ ] Delete the old test Shortcut that had the secret typed into it, if you still have it.
- [ ] Keep or delete the backup copy "Expense Tracker backup ..." in Drive (Config `last_backup` links to it).
- [ ] Optional: More > Payee rules > Add, pattern `GRAB`, category Grab, so new Grab rides go to Grab instead of Transport.
- [ ] Search the GitHub repo for a few characters of your secret: no results.
