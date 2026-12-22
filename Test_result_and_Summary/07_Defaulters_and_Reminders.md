# Module 07: Defaulters & Reminders

Run on 2026-12-22 19:50:19 · Result: **ALL PASSED**

| Type | Executed | Passed | Failed |
|---|---:|---:|---:|
| Automated test cases | 2 | 2 | 0 |
| Browser checks | 7 | 7 | 0 |

## Automated test cases

Each test runs against the real application on a fresh copy of the sample data.

### REM-01 — Defaulter list, group reminder and one-to-one reminder reach the right people

**Steps**

1. Chairman opens the defaulter list
2. Sends a group reminder
3. Sends a one-to-one reminder to A-103, and tries one to fully-paid A-101
4. A-103 and A-101 open Notices; Chairman opens Reminder Log

**Expected result:** A-103 is a defaulter, A-101 is not. Group reminder reaches all 12 residents. One-to-one to A-101 is refused. A-103 sees both messages; A-101 sees only the group one. The log records the one-to-one reminder.

**Actual result:** ✅ PASS (166 ms)

*Test file: `test/app.test.js`*

### REM-02 — Paying all overdue bills removes a member from the defaulter list

**Steps**

1. Secretary records UPI payments (with transaction numbers) for all of B-101's overdue bills
2. Open the defaulter list

**Expected result:** Payments are accepted and B-101 is no longer listed as a defaulter.

**Actual result:** ✅ PASS (66 ms)

*Test file: `test/app.test.js`*

## Browser checks (end-to-end in a real browser)

Performed by clicking through the actual web pages in headless Microsoft Edge.

| ID | Check | Result |
|---|---|---|
| UI-REM-01 | Member: "Notices & Reminders" page opens without errors | ✅ PASS |
| UI-REM-02 | Secretary: "Defaulters & Reminders" page opens without errors | ✅ PASS |
| UI-REM-03 | One-to-one reminder sent to a defaulter | ✅ PASS |
| UI-REM-04 | Group reminder sent to all 12 residents | ✅ PASS |
| UI-REM-05 | Secretary: "Reminder Log" page opens without errors | ✅ PASS |
| UI-REM-06 | Member: "Notices & Reminders" page opens without errors | ✅ PASS |
| UI-REM-07 | Member sees both personal and group notices | ✅ PASS |

