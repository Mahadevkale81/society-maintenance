# Module 08: Automatic Reminders

Run on 2026-12-22 19:08:52 · Result: **ALL PASSED**

| Type | Executed | Passed | Failed |
|---|---:|---:|---:|
| Automated test cases | 4 | 4 | 0 |
| Browser checks | 2 | 2 | 0 |

## Automated test cases

Each test runs against the real application on a fresh copy of the sample data.

### AUTO-01 — No automatic reminder before the 5th of the month

**Steps**

1. Run the reminder check on 4 April 2030

**Expected result:** No reminders are sent.

**Actual result:** ✅ PASS (395 ms)

*Test file: `test/features.test.js`*

### AUTO-02 — On 5 April, monthly and 6-monthly members who have not paid get reminders

**Steps**

1. Run the reminder check on 5 April 2030 at 9:00
2. Check each member's reminders
3. Run it again later the same day and on 20 April

**Expected result:** 1 monthly reminder (unpaid member, Rs 2,500 for Apr 2030 due 10 Apr) and 2 six-monthly reminders (Rs 15,000 for Apr-Sep; Rs 10,000 for the partly paid member). Paid and inactive members get none. Runs only once per month.

**Actual result:** ✅ PASS (411 ms)

*Test file: `test/features.test.js`*

### AUTO-03 — 6-monthly reminders only in April and October; a missed 5th is caught up later that month

**Steps**

1. Run the check on 5 May, 5 September and 8 October 2030

**Expected result:** May and September: monthly only. 8 October: monthly and 6-monthly (Oct 2030 - Mar 2031) for all three 6-monthly members.

**Actual result:** ✅ PASS (410 ms)

*Test file: `test/features.test.js`*

### AUTO-04 — Automatic reminders appear in the member's Notices and in the Reminder Log as automatic

**Steps**

1. Run the check for the 5th of this month on the sample data
2. a103 (unpaid) and a101 (paid) open Notices
3. Chairman opens Reminder Log

**Expected result:** a103 sees an automatic monthly reminder; a101 does not. The log shows it with sender "Automatic".

**Actual result:** ✅ PASS (357 ms)

*Test file: `test/features.test.js`*

## Browser checks (end-to-end in a real browser)

Performed by clicking through the actual web pages in headless Microsoft Edge.

| ID | Check | Result |
|---|---|---|
| UI-AUTO-01 | Automatic reminder is shown in the member's Notices | ✅ PASS |
| UI-AUTO-02 | Reminder Log lists automatic reminders as "Automatic" | ✅ PASS |

