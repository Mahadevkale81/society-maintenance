# Module 05: Expenses

Run on 2026-12-22 19:08:52 · Result: **ALL PASSED**

| Type | Executed | Passed | Failed |
|---|---:|---:|---:|
| Automated test cases | 1 | 1 | 0 |
| Browser checks | 6 | 6 | 0 |

## Automated test cases

Each test runs against the real application on a fresh copy of the sample data.

### EXP-01 — Expenses record who was paid and the UTR / cheque / cash memo number

**Steps**

1. Secretary adds expenses with: negative amount, future date, no payee, unknown mode, bank transfer without UTR, bad UTR, 5-digit cheque, cash without memo
2. Adds valid cash (memo CM/2026/77), bank transfer (UTR) and cheque (400999) expenses
3. Opens the expense list

**Expected result:** All invalid entries refused (400). Valid entries saved with payee, mode and number. Seeded security salary has a UTR; every cash expense has a cash memo number.

**Actual result:** ✅ PASS (79 ms)

*Test file: `test/app.test.js`*

## Browser checks (end-to-end in a real browser)

Performed by clicking through the actual web pages in headless Microsoft Edge.

| ID | Check | Result |
|---|---|---|
| UI-EXP-01 | Secretary: "Expenses" page opens without errors | ✅ PASS |
| UI-EXP-02 | Choosing Cash asks for the "Cash memo number" | ✅ PASS |
| UI-EXP-03 | Cash expense saved with cash memo number CM/UI/001 | ✅ PASS |
| UI-EXP-04 | Security salary saved as Bank Transfer with UTR | ✅ PASS |
| UI-EXP-05 | Expense list shows the cash memo number and UTR | ✅ PASS |
| UI-EXP-06 | Cash entries are marked "Original with Secretary" | ✅ PASS |

