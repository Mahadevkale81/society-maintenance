# Module 03: Site Settings

Run on 2026-12-22 19:08:52 · Result: **ALL PASSED**

| Type | Executed | Passed | Failed |
|---|---:|---:|---:|
| Automated test cases | 4 | 4 | 0 |
| Browser checks | 4 | 4 | 0 |

## Automated test cases

Each test runs against the real application on a fresh copy of the sample data.

### SET-01 — Site settings drive generated bills; invalid settings are refused

**Steps**

1. Admin saves due day 31 and maintenance 0
2. Admin saves maintenance Rs 3,000, due day 5, new society name
3. Secretary generates next month's bills twice

**Expected result:** Invalid values refused (400). New name shows for everyone. 12 bills of Rs 3,000 due on the 5th are created; generating again creates none.

**Actual result:** ✅ PASS (126 ms)

*Test file: `test/app.test.js`*

### SET-02 — Admin saves bank account and email settings; the email password is never shown

**Steps**

1. Admin saves an invalid IFSC, an invalid account number, and an email server without sender
2. Admin saves email server settings with a password
3. Saves again with the password left blank, then sends a test email
4. Secretary tries to open Settings

**Expected result:** Invalid values refused (400). Password is stored but returned blank with "password set". Blank password keeps the saved one; test email is delivered with the saved login. Secretary is refused (403).

**Actual result:** ✅ PASS (340 ms)

*Test file: `test/payments.test.js`*

### SET-03 — Test email diagnoses SMTP authentication failures without exposing credentials

**Steps**

1. Admin attempts Gmail SMTP with missing authentication
2. Admin saves a wrong email password and sends a test email

**Expected result:** Sending fails with an actionable 530/535 authentication message and never reveals encoded credentials (502).

**Actual result:** ✅ PASS (139 ms)

*Test file: `test/payments.test.js`*

### SET-04 — The email (SMTP) password is stored encrypted in the database

**Steps**

1. Admin saves an email password; read the raw value from the database
2. Open a database that still holds a plain-text email password (older version)
3. Open that database again with a different encryption key and look at Settings

**Expected result:** The stored value is AES-256-GCM ciphertext ("enc:v1:...") and does not contain the password. A plain-text password is encrypted when the app starts. With the wrong key the password counts as not set, so Admin must enter it again; nothing crashes.

**Actual result:** ✅ PASS (694 ms)

*Test file: `test/payments.test.js`*

## Browser checks (end-to-end in a real browser)

Performed by clicking through the actual web pages in headless Microsoft Edge.

| ID | Check | Result |
|---|---|---|
| UI-SET-01 | Admin: "Site Settings" page opens without errors | ✅ PASS |
| UI-SET-02 | Settings page has bank account and email sections | ✅ PASS |
| UI-SET-03 | Test email without email setup gives a clear message | ✅ PASS |
| UI-SET-04 | Admin saves settings | ✅ PASS |

