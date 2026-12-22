# Module 04: Maintenance Bills & Payments

Run on 2026-12-22 19:08:52 · Result: **ALL PASSED**

| Type | Executed | Passed | Failed |
|---|---:|---:|---:|
| Automated test cases | 4 | 4 | 0 |
| Browser checks | 15 | 15 | 0 |

## Automated test cases

Each test runs against the real application on a fresh copy of the sample data.

### BILL-01 — Member sees only their own bills with the correct pending amount

**Steps**

1. Log in as a103 (3 unpaid months) and open My Maintenance
2. Log in as a101 (fully paid)

**Expected result:** a103 sees 6 own bills, Rs 7,500 pending over 3 months, older months overdue. a101 has nothing pending.

**Actual result:** ✅ PASS (131 ms)

*Test file: `test/app.test.js`*

### BILL-02 — Recording a payment reduces the pending amount; overpayment is refused

**Steps**

1. Secretary opens C-101 pending bill
2. Records more than pending
3. Records an unknown mode
4. Records Rs 1,000 cash

**Expected result:** Overpayment and unknown mode refused (400). Rs 1,000 cash accepted; pending drops by 1,000 and status becomes partial.

**Actual result:** ✅ PASS (94 ms)

*Test file: `test/app.test.js`*

### BILL-03 — Recording a payment requires the UTR / UPI transaction / cheque number for that mode

**Steps**

1. Secretary records a Bank Transfer without UTR, a UPI payment without transaction number, a cheque with a 5-digit number
2. Secretary records a cheque with number 123456

**Expected result:** Missing or invalid numbers are refused (400) with the right field name. The valid cheque payment is saved with its number.

**Actual result:** ✅ PASS (83 ms)

*Test file: `test/app.test.js`*

### BILL-04 — Chairman and Secretary are residents with their own flat, bills, receipts and notices

**Steps**

1. Chairman opens My Maintenance, receipts, notices and payment info
2. Secretary opens the Dues list
3. Secretary tries to record a payment for the Secretary's own flat
4. Admin creates a chairman without a flat, and a member in the chairman's flat

**Expected result:** Chairman has flat A-201 with 6 bills and 6 receipts; both committee flats are in the dues list; recording own payment is refused (403); flat is required and cannot be shared; admin has no flat pages.

**Actual result:** ✅ PASS (182 ms)

*Test file: `test/app.test.js`*

## Browser checks (end-to-end in a real browser)

Performed by clicking through the actual web pages in headless Microsoft Edge.

| ID | Check | Result |
|---|---|---|
| UI-BILL-01 | Member: "My Maintenance" page opens without errors | ✅ PASS |
| UI-BILL-02 | Member dashboard shows total pending Rs 7,500 | ✅ PASS |
| UI-BILL-03 | Member dashboard shows the payment option (Monthly) | ✅ PASS |
| UI-BILL-04 | Secretary: "Dues & Payments" page opens without errors | ✅ PASS |
| UI-BILL-05 | Record payment: choosing Cheque asks for a required "Cheque number" | ✅ PASS |
| UI-BILL-06 | Record payment: for Cash the number is optional | ✅ PASS |
| UI-BILL-07 | Secretary records a cheque payment with its number | ✅ PASS |
| UI-BILL-08 | Recent payments shows the cheque number 700001 | ✅ PASS |
| UI-BILL-09 | Filtering bills by "Overdue" shows only overdue bills | ✅ PASS |
| UI-BILL-10 | Secretary: "My Maintenance" page opens without errors | ✅ PASS |
| UI-BILL-11 | Secretary sees own flat B-201 under My Maintenance | ✅ PASS |
| UI-BILL-12 | Chairman: "My Maintenance" page opens without errors | ✅ PASS |
| UI-BILL-13 | Chairman sees 6 bills for own flat A-201 | ✅ PASS |
| UI-BILL-14 | Member: "My Maintenance" page opens without errors | ✅ PASS |
| UI-BILL-15 | Member (phone): "My Maintenance" page opens without errors | ✅ PASS |

