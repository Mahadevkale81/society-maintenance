# Module 01: Login & Access Control

Run on 2026-12-22 19:50:19 · Result: **ALL PASSED**

| Type | Executed | Passed | Failed |
|---|---:|---:|---:|
| Automated test cases | 8 | 8 | 0 |
| Browser checks | 10 | 10 | 0 |

## Automated test cases

Each test runs against the real application on a fresh copy of the sample data.

### AUTH-01 — Login rejects a wrong password and works for every role

**Steps**

1. Log in as admin with a wrong password
2. Log in as admin, chairman, secretary and member a101 with correct passwords

**Expected result:** Wrong password is refused (401). Each correct login returns the right role and never returns the password hash.

**Actual result:** ✅ PASS (531 ms)

*Test file: `test/app.test.js`*

### AUTH-02 — Requests without logging in are refused

**Steps**

1. Without logging in, open My Maintenance, Users and Financial Health data

**Expected result:** All are refused with 401 (Please log in).

**Actual result:** ✅ PASS (12 ms)

*Test file: `test/app.test.js`*

### AUTH-03 — Each role can only reach its own areas

**Steps**

1. Admin opens Users, Settings and Financial Health
2. Chairman and Secretary open Financial Health, Dues, Defaulters, Users and Settings
3. Member opens My Maintenance, Financial Reports, Users, Dues, record payment and group reminder

**Expected result:** Admin: users and settings only. Chairman/Secretary: finance only, not users or settings. Member: own data and reports only (403 elsewhere).

**Actual result:** ✅ PASS (375 ms)

*Test file: `test/app.test.js`*

### AUTH-04 — Web page is served and unsafe requests are blocked

**Steps**

1. Open the home page and app script
2. Request files outside the web folder using ../ tricks
3. Post a login form from another site (non-JSON)

**Expected result:** Page and script load (200). Files outside the web folder are not served (404). Non-JSON form post is refused (415).

**Actual result:** ✅ PASS (37 ms)

*Test file: `test/app.test.js`*

### AUTH-05 — Users can change their own password and other sessions are invalidated

**Steps**

1. Log in as a101 in two sessions
2. Reject an incorrect current password and a too-short new password
3. Change the password
4. Verify the active session works, the other session ends, and the new password works

**Expected result:** Password changes require the current password and a 6-128 character replacement. Existing data is untouched.

**Actual result:** ✅ PASS (666 ms)

*Test file: `test/app.test.js`*

### AUTH-06 — Forgot password sends a one-time code to the registered email

**Steps**

1. Request recovery for an unknown username and a real account
2. Receive the code via the configured email server
3. Exhaust attempts, request a fresh code, reset the password, and verify the code cannot be reused

**Expected result:** Requests do not disclose account existence. Codes expire, allow five attempts and are single-use; resetting a password ends all account sessions.

**Actual result:** ✅ PASS (602 ms)

*Test file: `test/app.test.js`*

### AUTH-07 — Repeated wrong passwords are paused; the session cookie is Secure when hosted on HTTPS

**Steps**

1. Try to log in as secretary with a wrong password 10 times from one address
2. Try once more with the correct password
3. Log in as chairman (another username) from the same address
4. Start the app with COOKIE_SECURE and TRUST_PROXY (hosting set-up) and log in through two different forwarded addresses

**Expected result:** The 11th attempt is refused with 429 "Too many failed login attempts" even with the right password; other usernames are not affected. Behind HTTPS the cookie carries the Secure flag, and the pause is counted per forwarded client address.

**Actual result:** ✅ PASS (979 ms)

*Test file: `test/app.test.js`*

### AUTH-08 — First start on a hosting service creates an empty database with only one Admin

**Steps**

1. Create the first database with a too-short ADMIN_INITIAL_PASSWORD
2. Create it with a valid password, start the app and log in as that Admin
3. Try to create it again over the existing database

**Expected result:** A short password is refused. The new database has exactly one user (Admin), no bills, payments or expenses, and the Admin can log in. An existing database is never overwritten.

**Actual result:** ✅ PASS (260 ms)

*Test file: `test/app.test.js`*

## Browser checks (end-to-end in a real browser)

Performed by clicking through the actual web pages in headless Microsoft Edge.

| ID | Check | Result |
|---|---|---|
| UI-AUTH-01 | Wrong password shows "Invalid username or password" | ✅ PASS |
| UI-AUTH-02 | Login page opens the forgot password form | ✅ PASS |
| UI-AUTH-03 | Forgot password explains when outgoing email is not configured | ✅ PASS |
| UI-AUTH-04 | Signed-in users can open the password change form | ✅ PASS |
| UI-AUTH-05 | Password change form rejects mismatched confirmation | ✅ PASS |
| UI-AUTH-06 | Password change succeeds and keeps the current session active | ✅ PASS |
| UI-AUTH-07 | Password change restores the original test login | ✅ PASS |
| UI-AUTH-08 | Member menu has only 3 items (no committee or admin pages) | ✅ PASS |
| UI-AUTH-09 | Secretary menu has no admin pages | ✅ PASS |
| UI-AUTH-10 | Admin menu has no finance pages | ✅ PASS |

