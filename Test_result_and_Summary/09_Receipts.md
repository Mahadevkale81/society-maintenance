# Module 09: Receipts

Run on 2026-12-22 19:50:19 · Result: **ALL PASSED**

| Type | Executed | Passed | Failed |
|---|---:|---:|---:|
| Automated test cases | 4 | 4 | 0 |
| Browser checks | 10 | 10 | 0 |

## Automated test cases

Each test runs against the real application on a fresh copy of the sample data.

### RCT-01 — Member sees their receipts and downloads a valid PDF

**Steps**

1. a101 opens My Receipts
2. Downloads the newest receipt

**Expected result:** 6 receipts numbered R-xxxxxx. The download is a valid PDF file named Receipt-R-…-A-101-YYYY-MM.pdf showing receipt number, member name, Rs. 2,500.00 and society name.

**Actual result:** ✅ PASS (86 ms)

*Test file: `test/features.test.js`*

### RCT-02 — PDF receipt shows the UTR number, UPI transaction number or cheque number for the payment mode

**Steps**

1. a101 downloads one receipt for each payment mode in the sample data (Bank Transfer, UPI, Cheque, Cash)
2. Read the PDF text

**Expected result:** Bank Transfer receipt has "UTR number" and the UTR; UPI receipt has "UPI transaction number" and the number; Cheque receipt has "Cheque number" and the 6-digit number; Cash receipt has no number row. The old generic "Reference" label is gone.

**Actual result:** ✅ PASS (99 ms)

*Test file: `test/features.test.js`*

### RCT-03 — Receipt access: members only their own; Chairman/Secretary any; Admin none

**Steps**

1. a102 opens a101's receipt
2. Secretary and Chairman open it
3. Admin opens it
4. Open it without logging in

**Expected result:** a102: not found (404). Secretary and Chairman: 200. Admin: 403. Logged out: 401.

**Actual result:** ✅ PASS (415 ms)

*Test file: `test/features.test.js`*

### RCT-04 — A newly recorded payment gets a receipt showing the amount, cheque number and remaining balance

**Steps**

1. Secretary records Rs 1,000 by cheque 654321 for C-101
2. C-101 opens My Receipts and downloads the new receipt

**Expected result:** New receipt shows Rs. 1,000.00, "Cheque number 654321" and the balance left for that month. Every payment has a receipt number.

**Actual result:** ✅ PASS (179 ms)

*Test file: `test/features.test.js`*

## Browser checks (end-to-end in a real browser)

Performed by clicking through the actual web pages in headless Microsoft Edge.

| ID | Check | Result |
|---|---|---|
| UI-RCT-01 | Member "My Receipts" lists receipts | ✅ PASS |
| UI-RCT-02 | "Download PDF" link downloads a PDF file | ✅ PASS |
| UI-RCT-03 | UPI receipt PDF shows "UPI transaction number" and the number | ✅ PASS |
| UI-RCT-04 | Cheque receipt PDF shows "Cheque number" and the 6-digit number | ✅ PASS |
| UI-RCT-05 | Before verification, the online payment says "Receipt available after verification" (no download yet) | ✅ PASS |
| UI-RCT-06 | Receipt for the verified transfer shows "UTR number" and UIUTR0000001 | ✅ PASS |
| UI-RCT-07 | Receipt for the recorded cheque payment shows "Cheque number 700001" | ✅ PASS |
| UI-RCT-08 | After verification, "My Online Payments" has a "Download PDF" link for the receipt | ✅ PASS |
| UI-RCT-09 | Member downloads the online payment receipt: PDF with "UTR number" UIUTR0000001 | ✅ PASS |
| UI-RCT-10 | The same receipt number also appears in "My Receipts" | ✅ PASS |

