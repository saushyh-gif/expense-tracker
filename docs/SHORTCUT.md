# Apple Pay capture with an iPhone Shortcut

Every time you tap a card in Apple Wallet, an iPhone automation sends the merchant, amount and card to your tracker. It runs in the background with no confirmation.

You need: iOS 17 or later, the web app URL (ends with `/exec`) and your secret from the README setup.

## 1. Create the automation

1. Open the **Shortcuts** app and tap **Automation** at the bottom.
2. Tap **+** (top right), then **New Automation** if asked.
3. Scroll to **Wallet** and tap **Transaction**.
4. Under **Cards**, tick only payment cards: your DBS/POSB card(s), **YouTrip**, and any other bank card. **Leave Suica, T-money and IKEA unticked** so transit taps and loyalty cards are ignored.
5. Leave **Categories** and **Merchants** on Any.
6. Choose **Run Immediately**. Turn **Notify When Run** off.
7. Tap **Next**, then **New Blank Automation**.

## 2. Add the actions

Add these actions in order (use the search bar at the bottom to find each one).

**Action 1: Format Date**
1. Add **Format Date**. Set the date to **Current Date**.
2. Tap the arrow on the action and set **Date Format** to **ISO 8601**, and turn **Include ISO 8601 Time** on.

**Action 2: Get Contents of URL**
1. Add **Get Contents of URL**.
2. URL: paste your web app URL (the one ending in `/exec`).
3. Tap the arrow to expand it. Set **Method** to **POST**.
4. **Headers**: none needed.
5. **Request Body**: **JSON**. Add these fields, all of type **Text**:

| Key | Value |
|---|---|
| `secret` | your secret (paste it) |
| `merchant` | tap the value, choose **Shortcut Input**, then tap the blue Shortcut Input bubble. If the list shows Text, File Size and so on, tap **Type** and change it from Text to **Transaction**. Then pick **Merchant** |
| `amount` | **Shortcut Input**, then pick **Amount** |
| `card` | **Shortcut Input**, then pick **Card or Pass** (on some iOS versions it is called **Name**) |
| `datetime` | **Formatted Date** (from action 1) |

Leave `currency` out. The server reads it from the amount text, for example `S$4.50`, `¥1,200` or `₩5,000`. A plain `$` is treated as SGD. If you often pay in US dollars with a card that shows plain `$`, add a `currency` field with `USD` to a separate automation for that card.

**Action 3 (optional, for testing only): Show Notification**
Add **Show Notification** with **Contents of URL** as the text. You will see `{"ok":true,"status":"added",...}` after each tap. Delete this action once you have seen it work, so payments stay silent.

Tap **Done**.

## 3. Test it

1. Make a small Apple Pay purchase (or wait for your next one).
2. Within a few seconds, open the tracker app and pull down to refresh. The purchase appears with source **Apple Pay**.
3. If you also typed it by hand, or a bank email captured it, it shows in the **Inbox** as a possible duplicate. Pick **Same purchase** or **Both are real**. Nothing is deleted without you choosing.

## How the Apps Script redirect works (and why it is fine)

Apps Script web apps do not answer a POST directly. Google runs `doPost`, stores the reply, and answers with **HTTP 302**, pointing to a one-time `script.googleusercontent.com` address. The client must then fetch that address with **GET** to read the reply.

- **The write happens before the redirect.** Your transaction is saved as soon as `doPost` runs, whatever happens to the redirect afterwards.
- **Shortcuts follows the redirect** automatically and switches to GET for the 302, which is exactly what Apps Script expects, so **Contents of URL** contains the JSON reply.
- **The web app does the same**: `fetch` follows the redirect, and the googleusercontent reply allows cross-origin reads.

If your Shortcut ever shows an HTML page or an error instead of JSON, check the Transactions tab first. If the row is there, the save worked and only the reply was lost. If the row is not there, the request never reached Google: follow **Troubleshooting** below.

## Troubleshooting: "The network connection was lost" and no row

Every API call writes one line to Apps Script's log, so you can see which calls arrived. In the Apps Script editor open **Executions** (list icon), click a `doPost` row, and read the line that starts with `api`, for example `api {"action":"wallet","format":"json","ok":true,"status":"added"}`. Opening the tracker app shows up as `bootstrap`; an Apple Pay tap shows up as `wallet`. The line never contains your secret or what you bought.

If a tap left no `wallet` line, find out where it breaks with a test shortcut. In the Shortcuts app open the **Shortcuts** tab (not Automation), tap **+**, and add one **Get Contents of URL** action with your `/exec` URL. Run it with ▶ once on Wi-Fi and once on mobile data for each setup below, and note what it shows:

| Test | Set the action to | Expected reply |
|---|---|---|
| A | Method **GET**, no body | `{"ok":true,"service":"expense-tracker",...}` |
| B | Method **POST**, Request Body **JSON**, fields `secret` (your secret), `merchant` = `Shortcut test`, `amount` = `S$0.01` | `{"ok":true,"status":"added",...}` |
| C | Same as B, but Request Body **Form** | `{"ok":true,"status":"added",...}` |

What the results mean:
- **A fails:** Shortcuts cannot reach Google at all. Check **Settings > Apps > Shortcuts** (mobile data allowed), any VPN, and **iCloud Private Relay** or **Limit IP Address Tracking** for your network, then try again.
- **B fails and C works:** in your automation, change **Request Body** from JSON to **Form**. Keep the same fields. The server accepts both.
- **B and C work, but real taps still fail:** add a **Wait** action of 2 seconds as the first action of the automation, before Format Date. The automation starts during the payment, and the extra seconds give the phone time to finish it.
- **Everything works, but the automation still fails when you tap ▶ in it** (with "The network connection was lost", or a white page saying **400. That's an error**): the automation's own Get Contents of URL action is broken. Usually a hidden space or line break after `/exec`, or a stray row under Headers. Long-press the working action in the test shortcut, tap **Copy**, delete the old action in the automation, paste the copy below Format Date, and set `merchant`, `amount`, `card` and `datetime` to the Wallet variables again. A ▶ run should then reply `{"ok":false,"error":"Could not read the amount \"\""}`, which is correct because there was no tap.
- **Everything works, including ▶ in the automation:** the earlier failure was a one-off network drop. Leave the automation as it is.

Delete the test rows afterwards in the app (swipe left, Delete), and delete the test shortcut, since it holds your secret.

If the automation fires twice for one payment, the second call is recognised as the same purchase (same time, amount, merchant and card) and ignored.

## YouTrip and other foreign-currency spends

- The original amount and currency are stored (`amount`, `currency`), for example 1200 JPY.
- `amount_sgd` is filled from the **FX** tab, which holds a live `GOOGLEFINANCE` rate for each currency. A currency the tab does not have yet is added automatically; its SGD amount fills in within 5 minutes.
- To use the exact SGD amount YouTrip charged, open the transaction in the app, tap **More**, and type it into **Amount in SGD**. Your number is kept.
- Until the SGD amount is known, the spend is shown with "SGD pending" and is not counted in totals.

## Privacy note

The Shortcut holds your secret. Anyone who can open your Shortcuts app can read it. If you share the Shortcut, remove the secret first, and rotate it (run `rotateSecret` in Apps Script) if it ever leaks.
