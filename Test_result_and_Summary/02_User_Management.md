# Module 02: User Management

Run on 2026-12-22 19:50:19 · Result: **ALL PASSED**

| Type | Executed | Passed | Failed |
|---|---:|---:|---:|
| Automated test cases | 2 | 2 | 0 |
| Browser checks | 4 | 4 | 0 |

## Automated test cases

Each test runs against the real application on a fresh copy of the sample data.

### USR-01 — Admin creates, deactivates and resets users; duplicates and self-lockout are prevented

**Steps**

1. Admin creates member d101 (flat D-101)
2. Tries duplicate username, duplicate flat, member without flat, 3-character password
3. Resets d101 password, then deactivates d101
4. Tries to remove own admin role and to deactivate self

**Expected result:** User created and can log in. Duplicates/invalid refused. Password reset logs out old sessions and new password works. Deactivated user cannot log in. Admin cannot lock themself out.

**Actual result:** ✅ PASS (359 ms)

*Test file: `test/app.test.js`*

### USR-02 — Admin sets each resident's payment option (monthly / 6-monthly)

**Steps**

1. Admin opens Users
2. Sets a101 to "yearly"
3. Sets a101 to 6-monthly, then back to monthly

**Expected result:** a101 is monthly and a104 is 6-monthly in sample data. "yearly" is refused (400). Changes are saved.

**Actual result:** ✅ PASS (105 ms)

*Test file: `test/features.test.js`*

## Browser checks (end-to-end in a real browser)

Performed by clicking through the actual web pages in headless Microsoft Edge.

| ID | Check | Result |
|---|---|---|
| UI-USR-01 | Admin: "Users" page opens without errors | ✅ PASS |
| UI-USR-02 | Admin adds a member | ✅ PASS |
| UI-USR-03 | New member is saved with the 6-monthly payment option | ✅ PASS |
| UI-USR-04 | Admin deactivates the member | ✅ PASS |

