# Module 10: Online Payment & Verification

Run on 2026-12-22 19:50:19 · Result: **ALL PASSED**

| Type | Executed | Passed | Failed |
|---|---:|---:|---:|
| Automated test cases | 6 | 6 | 0 |
| Browser checks | 10 | 10 | 0 |

## Automated test cases

Each test runs against the real application on a fresh copy of the sample data.

### ONL-01 — Member pays by net banking: details are checked, status shows verification in progress, Secretary is emailed

**Steps**

1. a103 opens Pay and sees the society bank details
2. Submits with: too-short UTR, UTR with spaces, more than pending, future date, another member's bill
3. Submits a valid transfer with UTR utra1030001
4. Tries to submit again for the same bill, and reuses the same UTR on another bill
5. Check the email received and the defaulter list

**Expected result:** Invalid submissions refused. Valid one saved (UTR in capitals) with status pending; bill shows "verification in progress" and is not marked paid. Duplicate bill / UTR refused (409). Secretary gets an email with flat and UTR. The bill is not counted as overdue.

**Actual result:** ✅ PASS (350 ms)

*Test file: `test/payments.test.js`*

### ONL-02 — Secretary confirms the transfer: bill becomes Paid and the receipt appears for everyone

**Steps**

1. Member and Admin try to confirm (not allowed)
2. Secretary confirms the transfer, then tries to confirm it again
3. Secretary and Chairman open payment records; member opens bills, online payments and receipts
4. Member downloads the receipt of the online payment

**Expected result:** Member/Admin refused (403). Confirmation creates receipt R-xxxxxx, marks the bill Paid; second confirm refused (409). The payment is first in both committee members' records with UTR and "verified". The member can download the online payment's receipt as a PDF file showing Bank Transfer and the UTR.

**Actual result:** ✅ PASS (335 ms)

*Test file: `test/payments.test.js`*

### ONL-03 — Secretary rejects a transfer with a reason; member sees it and can submit again

**Steps**

1. a103 submits a transfer
2. Secretary rejects without a reason, then with a reason
3. a103 checks status and submits again with the same UTR

**Expected result:** Reason is required (400). Rejected status and reason visible to member; bill is no longer "in verification" and not paid; resubmission is accepted.

**Actual result:** ✅ PASS (198 ms)

*Test file: `test/payments.test.js`*

### ONL-04 — Secretary's own transfer is emailed to the Chairman, and only the Chairman can verify it

**Steps**

1. Chairman generates next month's bills
2. Secretary pays the Secretary's own bill by transfer
3. Secretary tries to confirm/reject it; Chairman confirms

**Expected result:** Email goes to the Chairman. Secretary is refused (403). Chairman's confirmation marks the Secretary's bill Paid.

**Actual result:** ✅ PASS (273 ms)

*Test file: `test/payments.test.js`*

### ONL-05 — Sample pending transfer from B-101 is waiting for verification

**Steps**

1. Chairman opens Payment Verification

**Expected result:** B-101's transfer with UTR UTR2026101200001 is listed as waiting.

**Actual result:** ✅ PASS (83 ms)

*Test file: `test/payments.test.js`*

### ONL-06 — Without email settings the status says so; without bank details members cannot pay

**Steps**

1. Admin clears email settings; C-101 submits a transfer
2. Admin clears the bank account number; C-101 tries to pay again

**Expected result:** Submission shows "Email not set up". Without bank details the Pay information is empty and payment is refused (400).

**Actual result:** ✅ PASS (254 ms)

*Test file: `test/payments.test.js`*

## Browser checks (end-to-end in a real browser)

Performed by clicking through the actual web pages in headless Microsoft Edge.

| ID | Check | Result |
|---|---|---|
| UI-ONL-01 | Pay dialog shows the society bank account and IFSC | ✅ PASS |
| UI-ONL-02 | Member submits a net banking transfer with its UTR | ✅ PASS |
| UI-ONL-03 | Bill shows "Payment verification in progress" | ✅ PASS |
| UI-ONL-04 | Menu shows 2 payments waiting for verification | ✅ PASS |
| UI-ONL-05 | Secretary: "Payment Verification" page opens without errors | ✅ PASS |
| UI-ONL-06 | Secretary confirms the transfer; message gives the receipt number | ✅ PASS |
| UI-ONL-07 | Secretary rejects a transfer with a reason | ✅ PASS |
| UI-ONL-08 | Waiting count disappears when nothing is left to verify | ✅ PASS |
| UI-ONL-09 | "Reviewed" list has the receipt download for the confirmed transfer | ✅ PASS |
| UI-ONL-10 | Member sees the confirmed transfer as "Paid" | ✅ PASS |

