# Society Maintenance Application — Test Summary

**Overall result: ✅ ALL TESTS PASSED**

| | |
|---|---|
| Run started | 2026-12-22 19:50:19 |
| Run finished | 2026-12-22 19:50:48 |
| Node.js | v25.9.0 |
| Operating system | Windows_NT 10.0.26300 |
| Browser for browser checks | msedge.exe |
| Test data | Fresh copy of the sample data for every run (your Backend\data\society.db is not touched) |

## Totals

| Type | Executed | Passed | Failed |
|---|---:|---:|---:|
| Automated test cases | 37 | 37 | 0 |
| Browser checks | 83 | 83 | 0 |
| **Total** | **120** | **120** | **0** |

## Results by module

| # | Module | Automated (pass/total) | Browser (pass/total) | Result | Details |
|---|---|---:|---:|---|---|
| 01 | Login & Access Control | 8/8 | 10/10 | ✅ PASS | [01_Login_and_Access_Control.md](01_Login_and_Access_Control.md) |
| 02 | User Management | 2/2 | 4/4 | ✅ PASS | [02_User_Management.md](02_User_Management.md) |
| 03 | Site Settings | 4/4 | 4/4 | ✅ PASS | [03_Site_Settings.md](03_Site_Settings.md) |
| 04 | Maintenance Bills & Payments | 4/4 | 15/15 | ✅ PASS | [04_Maintenance_Bills_and_Payments.md](04_Maintenance_Bills_and_Payments.md) |
| 05 | Expenses | 1/1 | 6/6 | ✅ PASS | [05_Expenses.md](05_Expenses.md) |
| 06 | Financial Health & Published Reports | 2/2 | 13/13 | ✅ PASS | [06_Financial_Health_and_Published_Reports.md](06_Financial_Health_and_Published_Reports.md) |
| 07 | Defaulters & Reminders | 2/2 | 7/7 | ✅ PASS | [07_Defaulters_and_Reminders.md](07_Defaulters_and_Reminders.md) |
| 08 | Automatic Reminders | 4/4 | 2/2 | ✅ PASS | [08_Automatic_Reminders.md](08_Automatic_Reminders.md) |
| 09 | Receipts | 4/4 | 10/10 | ✅ PASS | [09_Receipts.md](09_Receipts.md) |
| 10 | Online Payment & Verification | 6/6 | 10/10 | ✅ PASS | [10_Online_Payment_and_Verification.md](10_Online_Payment_and_Verification.md) |
| 11 | Web Interface (General) | 0/0 | 2/2 | ✅ PASS | [11_Web_Interface_General.md](11_Web_Interface_General.md) |

## Failures

None.

## Files in this folder

- `00_Test_Summary.md` — this summary
- `NN_<Module>.md` — test cases of each module with steps, expected and actual results
- `All_Test_Cases.csv` — all test cases in one sheet (opens in Excel)
- `raw/` — full console output and JSON results of both runs
- `screenshots/` — screens captured during the browser checks

## How to run again

```
npm run test:report
```
