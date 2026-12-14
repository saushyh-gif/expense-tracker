# Milestone 0: checks against real data

Read-only pass over the real mailbox (last 90 days of DBS alerts) and the real Sheet, done on 15 Dec 2026 before any v2 change. Names, account digits and references below are masked.

## What was checked

- About 200 DBS alert emails from `ibanking.alert@dbs.com`, grouped by format.
- One email of each format read in full and compared with what `Parser.js` expects.
- Every row of Transactions and ProcessedMessages.
- Other DBS senders (marketing, service notices) for card transaction alerts.

## Findings

| # | Finding | Effect | Fix |
|---|---|---|---|
| 1 | The first ingestion run found about 90 emails but takes at most 60 per run. It then marked the first run done and later runs only looked back 2 days. | 23 emails from 26 Nov to 11 Dec were never read: 14 PayNow payments, 5 incoming transfers, 1 NETS payment, 2 FAST transfers and 1 eDocument notice. | `Ingest.js` only moves the window forward when nothing is left waiting. New `catchUpEmails()` imports what was missed. |
| 2 | "FAST Interbank Funds Transfer" emails (money sent to an account number, here your own account at another bank) were not recognised. | The 23 Nov transfer was logged as `ignored:unrecognised`; the 27 Nov and 7 Dec ones were in the gap above. | `Parser.js` now reads them as `dbs_fast_out` (outgoing, completed only). In v2 they become transfers to Savings through a payee rule. |
| 3 | PayNow received, PayNow sent and NETS emails are HTML only (no plain text part). | None: all 61 imported rows match their emails. | None needed. HTML fixture added for FAST. |
| 4 | No card transaction emails arrive at all (card alerts are probably switched off for this card). | Apple Pay rows never have an email twin, so the email vs Apple Pay duplicate check has nothing to match today. | Kept as is. The check stays for safety. |
| 5 | The only real Apple Pay row so far: merchant in title case (for example "Ntuc Fp-..."), card name "DBS Visa Debit Card", SGD, time correct in SGT. The 4 Shortcut test rows are already deleted. | The planned v2 card map default fits: names containing "YouTrip" go to YouTrip, everything else to Spending. | None needed. Recheck once there are YouTrip or foreign currency taps. |
| 6 | Other ignored emails were OTPs, contact detail notices and eDocument notices. | Correctly ignored. | None. |
| 7 | Your Sheet has categories "Friends and splits" (in and out), "Allowance and transfers" and "Grab". | Matters for the v2 migration (Split category and transfers). | Decided with you before Milestone 1. |

## What you need to do

1. After `clasp push`, in the Apps Script editor pick **Ingest.gs** and run **catchUpEmails** once. It imports the 23 missed emails and the FAST transfer from 23 Nov. Running it twice is safe.
2. Check the new rows in the Transactions tab (they are uncategorised, like any new import).
