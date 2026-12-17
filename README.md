# Expense Tracker

A free personal expense and budget tracker for Singapore.

- **Google Sheet** is the database. You can read and edit it in the Sheets app any time.
- **Google Apps Script** (inside the Sheet) checks Gmail every 5 minutes for DBS/POSB alert emails and adds them, and runs a small JSON API.
- **An iPhone home-screen app** (a web app hosted free on GitHub Pages) shows your account balances, how much of your monthly budget is left, spending by category, and lets you add, edit and delete in seconds.
- **An iPhone Shortcut** captures every Apple Pay tap, including YouTrip spends in foreign currency.

No server to run, no App Store, no Xcode, no cost.

```
 DBS alert emails ──> Gmail ──(every 5 min, read-only)──┐
                                                         v
 iPhone app (GitHub Pages) <──JSON API──> Apps Script ──> Google Sheet <── you, in the Sheets app
 Apple Pay Shortcut ───────────POST────────┘
```

**Why the app is on GitHub Pages and not served by Apps Script:** Apps Script pages run inside a Google iframe, so they cannot register a service worker or set their own manifest. On the home screen they open as a plain Safari tab with a Google banner and no offline mode. GitHub Pages gives a real full-screen app that opens offline.

## Contents

1. [Setup, step by step](#setup-step-by-step)
2. [Using it every day](#using-it-every-day)
3. [Updating the code](#updating-the-code)
   - [Upgrading the Sheet to v2](#upgrading-the-sheet-to-v2)
   - [Data model (v2)](#data-model-v2)
4. [Security: what the secret protects](#security-what-the-secret-protects)
5. [Troubleshooting](#troubleshooting)
6. [Repo layout](#repo-layout)

Other guides: [Apple Pay Shortcut](docs/SHORTCUT.md) · [How to modify](docs/MODIFY.md) · [End-to-end checklist](docs/CHECKLIST.md)

---

## Setup, step by step

Plan about 45 minutes. Commands are for **PowerShell** on Windows, run inside this folder (`expense-tracker`).

### Part A: tools on your computer

1. **Install Node.js 22 or newer.** Check what you have:
   ```powershell
   node -v
   ```
   If it prints `v22` or higher, skip to step 2. Otherwise download the **LTS** installer from https://nodejs.org, run it with the default options, then close and reopen PowerShell and check again.

2. **Install clasp** (Google's command-line tool for Apps Script):
   ```powershell
   npm install -g @google/clasp
   ```
   Check it works with `clasp --version`.

3. **Run the tests** to make sure everything is in order:
   ```powershell
   npm test
   ```
   You should see `fail 0` at the end.

4. **Turn on the Apps Script API** for your Google account: open https://script.google.com/home/usersettings and switch **Google Apps Script API** to **On**. (clasp needs this to upload code.)

5. **Log clasp in to Google:**
   ```powershell
   clasp login
   ```
   A browser opens. Choose the Google account that receives your DBS emails and allow access. This token belongs to clasp on your computer (it lets clasp manage your scripts) and is saved in your user folder, outside this repo. It is not the app's access.

### Part B: create the Sheet and the script

6. **Create the Google Sheet with its script.** clasp may replace the manifest file while creating the project, so back it up first, then put it back:
   ```powershell
   Copy-Item apps-script\appsscript.json appsscript.backup.json
   ```
   ```powershell
   clasp create --type sheets --title "Expense Tracker" --rootDir apps-script
   ```
   ```powershell
   Move-Item -Force appsscript.backup.json apps-script\appsscript.json
   ```
   This makes a new Google Sheet called **Expense Tracker** in your Google Drive, and a file `.clasp.json` here that links this folder to it. `.clasp.json` is git-ignored on purpose.

7. **Upload the code:**
   ```powershell
   clasp push
   ```
   If it asks "Manifest file has been updated. Do you want to push and overwrite?", answer **y**.

8. **Open the script editor:** open the **Expense Tracker** Sheet in Google Drive, then **Extensions > Apps Script**. (Or run `clasp open-script`.)

9. **Build the tabs.** In the editor's top bar, pick the file **Setup.gs**, choose the function **setupSheet** in the dropdown, and press **Run**.
   - Google asks you to authorise. Click **Review permissions**, choose your account.
   - You will see "Google hasn't verified this app". This is normal for your own script: click **Advanced**, then **Go to Expense Tracker (unsafe)**.
   - It asks for exactly three things: **read your Gmail** (read-only), **see and edit this one spreadsheet**, and **run when you are not present** (the 5-minute trigger). Click **Allow**.
   - Back in the Sheet you now have tabs: Transactions, Categories, PayeeRules, Config, FX, ProcessedMessages, Summary.

10. **Create your secret.** Pick **Triggers.gs**, function **setupSecret**, **Run**. Open **Execution log** at the bottom and copy the 40-character secret. Save it in your password manager or Notes. You can always see it again under **Project Settings (gear icon) > Script Properties > API_SECRET**.

11. **Start the email check.** Pick **Triggers.gs**, function **installTriggers**, **Run**. From now on Google checks your Gmail every 5 minutes.

12. **Import recent emails now** instead of waiting: pick **Ingest.gs**, function **ingestEmails**, **Run**. The first run looks back 60 days (change `backfill_days` in the Config tab before this step if you want more or less). Open the Transactions tab: your DBS alerts are there.

13. **Set your monthly budget** later in the app (Budget tab > Set a budget). It is one amount for each calendar month.

### Part C: put the API online

14. **Deploy as a web app.** In the Apps Script editor: **Deploy > New deployment**. Click the gear next to "Select type" and choose **Web app**. Set:
    - Description: `v1`
    - Execute as: **Me**
    - Who has access: **Anyone**

    Click **Deploy** and copy the **Web app URL** (it ends with `/exec`). Keep it with your secret.

15. **Check the API works:**
    ```powershell
    powershell -ExecutionPolicy Bypass -File scripts\smoke-test.ps1
    ```
    Paste the URL and secret when asked. You should see three green OK lines.

### Part D: put the app on your iPhone

16. **Create a GitHub repository.** Sign in at https://github.com (create a free account if needed), click **New repository**, name it `expense-tracker`, choose **Public** (free GitHub Pages needs public; see the note below), and do not add any files. Then, in PowerShell:
    ```powershell
    git add -A
    ```
    ```powershell
    git commit -m "Expense tracker"
    ```
    ```powershell
    git branch -M main
    ```
    ```powershell
    git remote add origin https://github.com/YOUR-USERNAME/expense-tracker.git
    ```
    ```powershell
    git push -u origin main
    ```
    Nothing secret is in the repo: the URL and secret only ever live on your phone, in the Shortcut and in Script Properties. A test checks this on every run.

    *Private repo instead?* As a student you can get the free GitHub Student Developer Pack (https://education.github.com/pack), which includes GitHub Pro and allows Pages from a private repo. The steps are the same.

17. **Turn on GitHub Pages.** In the repo: **Settings > Pages > Build and deployment > Source: GitHub Actions**. Then open the **Actions** tab and wait for "Deploy web app" to go green (about a minute). Your app is at `https://YOUR-USERNAME.github.io/expense-tracker/`.

18. **Add it to your Home Screen.** On your iPhone, open that address in **Safari**, tap the **Share** button, then **Add to Home Screen**, then **Add**. Open it from the new icon (not from Safari, because the home-screen app keeps its own storage).

19. **Connect.** The app asks for the web app URL and the secret. Easiest way to get them onto the phone: put them in a note in Apple Notes (synced from your computer) and copy-paste, then delete the note. Tap **Connect**.

20. **Set up the Apple Pay Shortcut:** follow [docs/SHORTCUT.md](docs/SHORTCUT.md).

21. **Verify everything end to end:** go through [docs/CHECKLIST.md](docs/CHECKLIST.md).

Want to try the app before connecting? Open it with `?mock=1` at the end of the address (or tap "Try it with demo data first") for fake data that stays on the device.

---

## Using it every day

- **Add something in under 10 seconds:** tap **+**, type the amount (the keypad opens straight away), type the first letters of the payee (past payees are suggested and their usual category is picked for you), tap **Save**.
- **Accounts:** tap **Update balance** and type what your DBS/POSB or YouTrip app shows. From then on the balance is that number plus every transaction after it, and the app tells you how far off it was ("You were S$12.30 off"). Do it whenever you like; History shows each update. **+ Add wallet** adds a YouTrip currency. The total converts YouTrip wallets to SGD with rates taken once a day, so it is approximate. Savings is not tracked.
- **Home account:** the card at the top of Home shows one account. Tap its name to pick another, or All accounts for the total. The choice is kept on the phone.
- **Inbox:** bank alerts from unknown payees land here without a category. Tap a category chip once. Tick "Always use this for ..." first to create a payee rule, which also categorises any other waiting items from the same payee. Money you moved to your own account (for example the FAST transfers to Savings) gets **To Savings** or **To YouTrip** instead: it becomes a transfer.
- **Tabs:** Home, Transactions, Accounts, Budget and More. Things to review (categorise, possible duplicates, repayments to link) show as a strip at the top of Home and as a red number on the Home tab; tap it for the Inbox.
- **Budget:** one amount for the whole month (Budget > Set a budget). The circle drains as you spend and changes colour: green with more than half left, yellow at 20 to 50%, red under 20%, and "Over budget" below zero. It counts your share of every expense (after split repayments) from all accounts in SGD. Transfers and income never count. Changing the amount applies from this month on; past months keep theirs. For a one-off like a flight, open it and switch on **Leave out of budget**: it still counts in spending, and the Budget screen lists it with a **Count it in the budget** button.
- **Spending by category:** a donut on Home for this month, last month, all time or your own dates. It shows your share after split repayments; transfers and income are left out. Tap a category for its transactions.
- **Cash flow:** money in and out this month on Home; tap it for weeks (1st to 7th, 8th to 14th, and so on) or the last 6 months. Tap a bar for its amounts, or open "Show as a table". Transfers are not counted, and a friend's repayment lowers the original expense instead of counting as money in.
- **Splits:** you paid S$84 for dinner and three friends PayNow you S$21 each. Give each PayNow the **Split** category (the Inbox then opens the linking sheet straight away), and link it to the dinner. Your share (S$21) is what counts as spending, in the month of the dinner; the linked repayments do not count as income. Balances still show the full amounts, because that money really moved. One repayment can cover several meals, and one meal can take several repayments. Open an expense and tap **Add repayment**, or a repayment and tap **Link**, to see or change the links. Unlinked repayments wait in the Inbox under **Needs linking**.
- **When a friend sends extra:** Mum pays you back S$100 for a S$95.20 meal and says keep the change. Link S$95.20 to the meal, then tap **Keep the rest as income** and pick a category such as Allowance. The S$4.80 counts as Allowance income (in the app and the Summary tab) and leaves Needs linking. Tap **Change** on the repayment to pick another category or put it back.
- **Transfers:** money between your own accounts (Spending, YouTrip wallets, Savings) is never spending or income, so it stays out of every total and only moves balances. Add one with **+ > Transfer** (pick From and To; when the currencies differ, also type the amount that arrived, for example S$100 became JPY 11,250). To fix an existing row, open it and switch it to **Transfer**. Tick "Always treat this payee as a transfer" to make the next ones automatic. Transactions > **Transfers** lists them.
- **Possible duplicates** (for example you typed a purchase and Apple Pay also captured it) wait in the Inbox and are left out of totals until you choose.
- **Edit or delete:** tap any transaction. Swipe left on a row to delete. Every delete has **Undo**, and deletes are soft: the row stays in the Sheet with `deleted` = TRUE.
- **Pull down** on any screen to refresh.
- **Offline:** the app opens with your last synced data. Things you add offline are kept on the phone and sent when you are back online.
- **In the Sheet:** type new rows straight into the Transactions tab (date, amount, payee, category is enough). They get an id and defaults automatically. Any row you edit by hand is marked `user_edited` = TRUE and email imports never change it.
- **Summary tab:** categories down the side, the last 12 months across, then total spent, income, net, the monthly budget, one-offs left out of it, and budget left. Like the app, it subtracts split repayments linked in the SplitLinks tab, so spending is your share and a linked repayment is not income. It updates by itself.

## Updating the code

- **Web app** (`web/`): edit, bump `VERSION` in `web/sw.js` (so phones fetch the new files), then `git commit` and `git push`. GitHub deploys it after the tests pass. On the phone, close and reopen the app (twice if needed).
- **Apps Script** (`apps-script/`): run `npm test`, then `clasp push`. The 5-minute email job uses the new code at once. The **web API** keeps running the old version until you publish a new one: **Deploy > Manage deployments**, pencil icon, Version: **New version**, **Deploy**. The URL stays the same.
- **New columns:** add the name to `TX_HEADERS` in `apps-script/Repo.js`, `clasp push`, then run `setupSheet` again. It adds the column at the end without touching your data. See [docs/MODIFY.md](docs/MODIFY.md).

### Upgrading the Sheet to v2

Run this once, after `clasp push` of the v2 code: in the Apps Script editor pick **Migrate.gs**, function **migrateV2**, **Run**, then open **Execution log**.

1. It first checks what needs changing. If nothing does, it stops and changes nothing.
2. It makes a backup copy of the whole spreadsheet in your Drive, named **Expense Tracker backup YYYY-MM-DD HHmm**, and prints its link in the log (also saved as `last_backup` in Config). If Drive refuses, it copies every tab inside the file as hidden `bak_...` tabs instead. If neither works it stops before changing anything.
3. It adds the new columns and tabs, renames the two old combined categories (below), and fills the new columns on every row. It never deletes a row and never changes a value that is already there, except the category renames.
4. Running it again is safe: the second run finds nothing to do.

Category changes it makes:

| Old | New |
|---|---|
| Allowance and transfers | **Allowance** (income) |
| Friends and splits, money in | **Split** (friends paying you back) |
| Friends and splits, money out | **Friends** |

A payee rule for the old friends category becomes two rules: money in goes to Split, money out goes to Friends. Check those rows once afterwards; a payment to a friend that was really your share of a meal may belong in Food instead.

To undo the whole migration, open the backup copy from the log link and use it instead (or copy its tabs back).

### Data model (v2)

Balances and budget figures are always worked out from the rows below; nothing stores a running total.

**Transactions**, new columns (added at the end, so older columns never move):

| Column | Meaning |
|---|---|
| `type` | expense, income or transfer. Filled from `direction` for older rows. |
| `account` | Spending, YouTrip or Savings. Apple Pay rows use `card_account_map` in Config (default: YouTrip cards go to YouTrip). |
| `wallet_currency` | The YouTrip wallet the money came out of or went into (the transaction currency by default). |
| `to_account`, `to_currency`, `to_amount` | The receiving side of a transfer. Blank for anything else. |
| `exclude_from_budget` | Tick to leave a one-off (for example a flight) out of the monthly budget. |
| `rest_category` | Split repayments only: the income category for the part not linked to an expense (for example Allowance). Blank: it waits in Needs linking. Added automatically the first time the script runs after the update. |

**FX** gains `snapshot` and `as_of`: once a day the 5-minute job copies each valid live rate into `snapshot` (a rate that is blank or an error keeps yesterday's). Balances use the snapshot so the total does not move during the day; `rates_as_of` in Config says when it was taken.

`amount_sgd` is the SGD value of the row, fixed when the row is saved. For transfers, `account`, `currency` and `amount` describe the sending side.

**New tabs:**

| Tab | Columns | Used for |
|---|---|---|
| Accounts | account, currency, tracked, sort | One row per account and wallet currency. Savings is not tracked (it only receives transfers). |
| BalanceAnchors | id, account, currency, balance, datetime, note, created_at | Real balances you enter; balances are worked out from the latest one plus later rows. |
| Budgets | month, amount, updated_at | One overall monthly budget. A row applies from its month (YYYY-MM) until the next row. |
| SplitLinks | id, expense_id, repayment_id, amount_sgd, created_at | Which repayment covers how much of which expense. |

**PayeeRules** gains `direction` (blank, in or out), `type` and `to_account`: a row with type `transfer` and to_account `Savings` turns matching money out into a transfer to Savings (and money in into a transfer from Savings) instead of giving it a category. **Categories** gains the built-in **Split** category, which cannot be renamed or deleted.

## Security: what the secret protects

The web app is deployed for **Anyone**, which means anyone on the internet who learns the URL can send it requests. The only lock is the secret:

- Every request without the exact secret gets `unauthorised` and no data. The secret is compared in constant time and only travels inside the request body over HTTPS, never in a URL, so it does not end up in browser history or server logs.
- **If the secret leaks** (a screenshot, a shared Shortcut, someone using your unlocked phone), that person can read, change and delete your transactions until you change it. They cannot read your Gmail or other files: the script only exposes the actions in `Api.js`.
- **To change it:** run `rotateSecret` in the Apps Script editor, then reconnect the app (More > Disconnect, then connect) and update the Shortcut.
- The URL is long and random but not secret enough on its own; treat it like an address, and the secret like the key.
- The script runs as you, so a bug in it could in theory misuse its three permissions (read Gmail, edit this one Sheet, manage its own triggers). It cannot send email, see other files, or reach other websites.

Scopes used: `gmail.readonly`, `spreadsheets.currentonly`, `script.scriptapp`. Gmail is read through the Gmail API (the "advanced service"), because the simpler GmailApp service would need full Gmail access.

## Troubleshooting

| Problem | Fix |
|---|---|
| App says "Wrong secret" | Copy the secret again from Script Properties; check there is no space at the end. |
| App says "Unexpected reply from the server" | The URL must end in `/exec` and the deployment must be "Anyone". Make a new version after `clasp push`. |
| Emails not appearing | Apps Script editor > **Executions** shows each run of `ingestEmails` and any error. Check the trigger exists under **Triggers** (clock icon). The ProcessedMessages tab shows what each email was: `added`, `duplicate`, or `ignored:<reason>`. |
| A DBS email is `ignored:unrecognised` | It is a format the parser does not know yet. See "Add a new email format" in [docs/MODIFY.md](docs/MODIFY.md). |
| Some DBS emails never show up in ProcessedMessages | In the Apps Script editor run **catchUpEmails** once (pick **Ingest.gs**). It looks back `backfill_days`, imports anything missed, retries emails once logged as `ignored:unrecognised`, and is safe to run again. |
| Foreign spend shows "SGD pending" | Its currency was just added to the FX tab. The rate fills in within 5 minutes; or type the SGD amount yourself. |
| `clasp push` says the Apps Script API is disabled | Do step 4 again and wait a minute. |
| `clasp` errors about Node | Run `node -v`; you need 22 or newer. |
| Cannot select a category in the Sheet | The dropdown only allows names in the Categories tab. Add the category there first. |

Apps Script limits for free accounts allow 90 minutes of trigger run time a day; each 5-minute check takes a few seconds, so you use well under half.

## Repo layout

```
apps-script/          Code that runs inside Google (pushed with clasp)
  Parser.js           DBS email parser, pure function, no Google services
  Dedupe.js, Rules.js Duplicate keys and matching, payee rules (pure)
  Time.js             Singapore-time date helpers (pure)
  Wallet.js           Apple Pay amount parsing and endpoint
  Repo.js             Reads and writes Sheet tabs by column name
  Transactions.js     Shared rules: new rows, fixing hand-typed rows, FX
  Ingest.js           The 5-minute Gmail job
  Api.js              doGet / doPost JSON API
  Setup.js            setupSheet(): tabs, validation, Summary
  Migrate.js          migrateV2(): one-off v2 upgrade with backup
  Accounts.js         Wallets, balances you enter, daily rate snapshot
  Splits.js           Links between split repayments and expenses, with guard rails
  Budget.js           The one monthly budget (Budgets tab)
  Triggers.js         installTriggers(), setupSecret(), onEdit()
  appsscript.json     Manifest: timezone, scopes, web app settings
web/                  The iPhone app (static files, no build step)
  index.html, styles.css, sw.js, manifest.webmanifest, icons/
  js/                 app, api, store, stats, format, csv, ui, mock, views/
tests/                node:test suites and email fixtures
scripts/              smoke-test.ps1, serve.js (local preview), make-icons.js
docs/                 SHORTCUT.md, MODIFY.md, CHECKLIST.md
.github/workflows/    GitHub Pages deploy (runs the tests first)
.clasp.json.example   Template for .clasp.json (the real one is git-ignored)
```

Try the app on your computer: `npm run serve`, then open http://localhost:5173/?mock=1.
