# Module 06: Financial Health & Published Reports

Run on 2026-12-22 19:08:52 · Result: **ALL PASSED**

| Type | Executed | Passed | Failed |
|---|---:|---:|---:|
| Automated test cases | 2 | 2 | 0 |
| Browser checks | 13 | 13 | 0 |

## Automated test cases

Each test runs against the real application on a fresh copy of the sample data.

### FIN-01 — Financial health figures are consistent and a published report reaches residents

**Steps**

1. Chairman opens Financial Health for the last 6 months
2. Tries an invalid range (From after To)
3. Publishes the report with notes
4. Member b102 and the Secretary open Financial Reports and Notices

**Expected result:** Billed = 12 flats x 6 months x Rs 2,500; pending = billed - collected; net = received - expenses; 100% only when nothing is pending. Invalid range refused. Report shows publisher "Rajesh Sharma (Chairman)", notes, and a notice reaches all residents. No defaulter names in the report.

**Actual result:** ✅ PASS (166 ms)

*Test file: `test/app.test.js`*

### FIN-02 — Published reports never show 100% collection while bills are pending

**Steps**

1. Member opens Financial Reports (two sample reports: May-Jul and Aug-Oct)

**Expected result:** May-Jul: 100%, nothing pending, 0 flats with unpaid bills. Aug-Oct: below 100%, amount pending, 4 or more flats with unpaid bills. Every month shows 100% only if nothing is pending.

**Actual result:** ✅ PASS (66 ms)

*Test file: `test/features.test.js`*

## Browser checks (end-to-end in a real browser)

Performed by clicking through the actual web pages in headless Microsoft Edge.

| ID | Check | Result |
|---|---|---|
| UI-FIN-01 | Member dashboard shows the latest report published by the Chairman | ✅ PASS |
| UI-FIN-02 | Member menu has "Financial Reports" | ✅ PASS |
| UI-FIN-03 | Member received a notice for each published report | ✅ PASS |
| UI-FIN-04 | Member: "Financial Reports" page opens without errors | ✅ PASS |
| UI-FIN-05 | Secretary: "Financial Health" page opens without errors | ✅ PASS |
| UI-FIN-06 | Secretary: "Financial Health" page opens without errors | ✅ PASS |
| UI-FIN-07 | Financial Health shows the verified payment first in "Latest payments & receipts" | ✅ PASS |
| UI-FIN-08 | Publishing a report confirms that all residents were notified | ✅ PASS |
| UI-FIN-09 | Secretary: "Financial Reports" page opens without errors | ✅ PASS |
| UI-FIN-10 | Chairman: "Financial Health" page opens without errors | ✅ PASS |
| UI-FIN-11 | Chairman sees the payment the Secretary verified, without reloading data by hand | ✅ PASS |
| UI-FIN-12 | Financial Health has 3 labelled sections (period, money in/out, as of today) | ✅ PASS |
| UI-FIN-13 | Chairman: "Financial Reports" page opens without errors | ✅ PASS |

