# Module 01: Login & Access Control

Run on 2026-12-22 18:28:14 · Result: **ALL PASSED**

| Type | Executed | Passed | Failed |
|---|---:|---:|---:|
| Automated test cases | 6 | 6 | 0 |
| Browser checks | 10 | 10 | 0 |

## Automated test cases

Each test runs against the real application on a fresh copy of the sample data.

### AUTH-01 — Login rejects a wrong password and works for every role

**Steps**

1. Log in as admin with a wrong password
2. Log in as admin, chairman, secretary and member a101 with correct passwords

**Expected result:** Wrong password is refused (401). Each correct login returns the right role and never returns the password hash.

**Actual result:** ✅ PASS (480 ms)

*Test file: `test/app.test.js`*

### AUTH-02 — Requests without logging in are refused

**Steps**

1. Without logging in, open My Maintenance, Users and Financial Health data

**Expected result:** All are refused with 401 (Please log in).

**Actual result:** ✅ PASS (13 ms)

*Test file: `test/app.test.js`*

### AUTH-03 — Each role can only reach its own areas

**Steps**

1. Admin opens Users, Settings and Financial Health
2. Chairman and Secretary open Financial Health, Dues, Defaulters, Users and Settings
3. Member opens My Maintenance, Financial Reports, Users, Dues, record payment and group reminder

**Expected result:** Admin: users and settings only. Chairman/Secretary: finance only, not users or settings. Member: own data and reports only (403 elsewhere).

**Actual result:** ✅ PASS (357 ms)

*Test file: `test/app.test.js`*

### AUTH-04 — Web page is served and unsafe requests are blocked

**Steps**

1. Open the home page and app script
2. Request files outside the web folder using ../ tricks
3. Post a login form from another site (non-JSON)

**Expected result:** Page and script load (200). Files outside the web folder are not served (404). Non-JSON form post is refused (415).

**Actual result:** ✅ PASS (15 ms)

*Test file: `test/app.test.js`*

### AUTH-05 — Users can change their own password and other sessions are invalidated

**Steps**

1. Log in as a101 in two sessions
2. Reject an incorrect current password and a too-short new password
3. Change the password
4. Verify the active session works, the other session ends, and the new password works

**Expected result:** Password changes require the current password and a 6-128 character replacement. Existing data is untouched.

**Actual result:** ✅ PASS (699 ms)

*Test file: `test/app.test.js`*

### AUTH-06 — Forgot password sends a one-time code to the registered email

**Steps**

1. Request recovery for an unknown username and a real account
2. Receive the code via the configured email server
3. Exhaust attempts, request a fresh code, reset the password, and verify the code cannot be reused

**Expected result:** Requests do not disclose account existence. Codes expire, allow five attempts and are single-use; resetting a password ends all account sessions.

**Actual result:** ✅ PASS (512 ms)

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

