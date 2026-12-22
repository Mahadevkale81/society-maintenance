# Society Maintenance Application — Technical Document

| | |
|---|---|
| Document version | 1.0 |
| Date | 13 October 2026 |
| Application version | 1.0.0 ([package.json:3](../Backend/package.json#L3)) |
| Source reviewed | Every file in `F:\AI\Test_Project` (list in [Appendix A](#appendix-a--files-reviewed)) and the live database `Backend\data\society.db` (read-only inspection on 13 Oct 2026) |
| Prepared by | Claude (AI assistant), acting as technical architect |

### How to read this document

This document only describes what was found in the project. Every statement carries a reference to the file and line it comes from, written as **file:line** (for example [server.js:7](../Backend/server.js#L7)). The links open the file at that line in VS Code.

Two markers are used:

- **NOT FOUND** — I looked for this in the project and there is no reference to it. These are gaps, not features.
- **RECOMMENDATION (not implemented)** — my suggestion as architect. It is not in the project and needs your decision before anyone relies on it.

Line numbers are correct for the code as reviewed on 13 October 2026; they will move when the code changes.

---

## Contents

1. [Application Overview](#1-application-overview)
2. [Application Architecture](#2-application-architecture)
3. [Application Tooling](#3-application-tooling)
4. [User Guide](#4-user-guide)
5. [Data Model and ER Diagram](#5-data-model-and-er-diagram)
6. [Disaster Recovery Plan](#6-disaster-recovery-plan)
7. [Standard Operating Procedures](#7-standard-operating-procedures)
8. [Summary of Gaps (NOT FOUND)](#8-summary-of-gaps-not-found)
- [Appendix A — Files reviewed](#appendix-a--files-reviewed)
- [Appendix B — Glossary](#appendix-b--glossary)

---

## 1. Application Overview

### 1.1 Purpose

A web application for a housing society to manage monthly maintenance: bills, payments, receipts, expenses, defaulters, reminders and publishing the society's financial health to residents ([PLAN.md:1-17](../PLAN.md#L1), [README.md:1-3](../README.md#L1)).

It is a **local** application: by default it listens only on the computer it runs on, `http://127.0.0.1:3000` ([server.js:7-8](../Backend/server.js#L7)). It has not been published or deployed anywhere ([PLAN.md:14](../PLAN.md#L14)).

### 1.2 Roles

Four roles exist ([src/db.js:10](../Backend/src/db.js#L10), [src/app.js:24-29](../Backend/src/app.js#L24)).

| Role | What the role can do | Has a flat and pays maintenance | Reference |
|---|---|---|---|
| **Admin** | Manage users and site settings only. No access to finance. | No | [src/app.js:25](../Backend/src/app.js#L25), [src/db.js:142-143](../Backend/src/db.js#L142) |
| **Chairman** | All finance and reporting: bills, payments, expenses, verification, defaulters, reminders, financial health, publishing | Yes | [src/app.js:26](../Backend/src/app.js#L26) |
| **Secretary** | Same as Chairman | Yes | [src/app.js:26](../Backend/src/app.js#L26) |
| **Member** | Read-only view of own maintenance, receipts, notices and published reports; can report an online (bank transfer) payment | Yes | [src/app.js:28](../Backend/src/app.js#L28), [src/app.js:445-462](../Backend/src/app.js#L445) |

Two rules restrict the Chairman and Secretary on their own flat:

- They cannot record a payment for their own flat ([src/app.js:314-316](../Backend/src/app.js#L314)).
- They cannot verify their own online payment ([src/app.js:555-557](../Backend/src/app.js#L555)).

### 1.3 Functional scope

| Feature | Summary | Reference |
|---|---|---|
| Login and sessions | Username + password; 8-hour session cookie | [src/app.js:124-140](../Backend/src/app.js#L124), [src/auth.js:4](../Backend/src/auth.js#L4) |
| Self-service password change | Any logged-in user can change their password after verifying the current one; other sessions are invalidated | [src/app.js](../Backend/src/app.js) |
| User management | Add, edit, deactivate users, reset passwords, set role, flat and payment option. Users are never deleted. | [src/app.js:145-216](../Backend/src/app.js#L145) |
| Site settings | Society name and address, currency, monthly amount, due day, reminder wording, bank account, email server | [src/app.js:225-281](../Backend/src/app.js#L225) |
| Monthly bills | One bill per resident per month, created on request | [src/app.js:290-299](../Backend/src/app.js#L290) |
| Recording payments | Cash, UPI, Cheque, Bank Transfer, with UTR / UPI transaction / cheque number | [src/app.js:311-327](../Backend/src/app.js#L311), [src/app.js:340-355](../Backend/src/app.js#L340) |
| Online payment by bank transfer | Resident reports a transfer with its UTR; Secretary verifies; then it is marked paid | [src/app.js:524-583](../Backend/src/app.js#L524) |
| Email to Secretary | Sent when a resident reports a transfer | [src/app.js:487-518](../Backend/src/app.js#L487), [src/mailer.js](../Backend/src/mailer.js) |
| PDF receipts | One per payment, downloadable | [src/app.js:586-616](../Backend/src/app.js#L586), [src/receipt.js](../Backend/src/receipt.js) |
| Expenses | Payee, mode and proof number (UTR / cheque / cash memo) | [src/app.js:330-371](../Backend/src/app.js#L330) |
| Defaulters and reminders | Group reminder (all residents) and one-to-one reminder | [src/app.js:412-442](../Backend/src/app.js#L412) |
| Automatic reminders | Monthly payers on the 5th; 6-monthly payers on 5 April and 5 October | [src/scheduler.js:1-14](../Backend/src/scheduler.js#L1) |
| Financial health | Collection, pending, expenses, cash balance for a chosen period | [src/finance.js:109-170](../Backend/src/finance.js#L109) |
| Publishing reports | Snapshot published to residents, with a notice | [src/app.js:386-409](../Backend/src/app.js#L386) |

### 1.4 Not in scope / NOT FOUND

- **NOT FOUND:** hosting on the internet, a domain name or HTTPS certificate. The server binds to `127.0.0.1` ([server.js:8](../Backend/server.js#L8)).
- **NOT FOUND:** editing or deleting a payment, bill or expense once saved. No route uses `DELETE`, and there is no update route for payments, dues or expenses ([src/app.js:124-616](../Backend/src/app.js#L124)).
- **NOT FOUND:** real payment gateway integration. Online payment is a bank transfer the member reports; the app does not talk to any bank ([src/app.js:524-543](../Backend/src/app.js#L524)).
- **NOT FOUND:** SMS or WhatsApp messages. Reminders are shown inside the app ([README.md](../README.md)); only the Secretary notification uses email.
- **NOT FOUND:** support for more than one society in one installation.
- **NOT FOUND:** service levels (SLA), number of expected users, or performance targets.

---

## 2. Application Architecture

### 2.1 Architecture style

A single-process monolith. One Node.js process serves the web page, the JSON API and the background reminder job, and stores everything in one SQLite database file.

- One HTTP server created in `createApp()` ([src/app.js:115](../Backend/src/app.js#L115), [src/app.js:674-684](../Backend/src/app.js#L674)), started by [server.js:16-20](../Backend/server.js#L16).
- The browser part is a single-page app built without any framework ([public/index.html:11-12](../Frontend/index.html#L11), [public/app.js](../Frontend/app.js)).
- Data is in SQLite through Node's built-in `node:sqlite` ([src/db.js:2](../Backend/src/db.js#L2), [src/db.js:160-168](../Backend/src/db.js#L160)).

![Architecture diagram](diagrams/architecture.png)

*Figure 1 — Architecture. Source: [diagrams/architecture.mmd](diagrams/architecture.mmd) (also as [SVG](diagrams/architecture.svg)).*

### 2.2 Components

| Component | File | Responsibility | Key references |
|---|---|---|---|
| Entry point | [server.js](../Backend/server.js) | Reads `PORT`, `HOST`, `DB_FILE`; refuses to start if the database file is missing; starts the HTTP server and the reminder scheduler | [server.js:7-20](../Backend/server.js#L7) |
| HTTP server, router, API | [src/app.js](../Backend/src/app.js) | Static files, 32 JSON routes, role checks, validation, security headers, error handling | Router [115-121](../Backend/src/app.js#L115), dispatcher [619-653](../Backend/src/app.js#L619) |
| Authentication | [src/auth.js](../Backend/src/auth.js) | scrypt password hashing, sessions in the database | [src/auth.js:6-43](../Backend/src/auth.js#L6) |
| Database | [src/db.js](../Backend/src/db.js) | Schema, default settings, migrations, transactions | Schema [4-111](../Backend/src/db.js#L4), migrations [148-158](../Backend/src/db.js#L148) |
| Finance logic | [src/finance.js](../Backend/src/finance.js) | Bill status, defaulters, reminder texts, financial health | [src/finance.js:11-170](../Backend/src/finance.js#L11) |
| Automatic reminders | [src/scheduler.js](../Backend/src/scheduler.js) | Hourly check; sends monthly and 6-monthly reminders once | [src/scheduler.js:38-93](../Backend/src/scheduler.js#L38) |
| PDF receipts | [src/receipt.js](../Backend/src/receipt.js) | Builds a one-page PDF without any library | [src/receipt.js:31-103](../Backend/src/receipt.js#L31) |
| Email | [src/mailer.js](../Backend/src/mailer.js) | Minimal SMTP client: SSL, STARTTLS or none; AUTH LOGIN | [src/mailer.js:104-140](../Backend/src/mailer.js#L104) |
| Helpers | [src/util.js](../Backend/src/util.js) | Money in paise, dates, input validation, templates | [src/util.js:3-78](../Backend/src/util.js#L3) |
| Sample data | [src/seed.js](../Backend/src/seed.js), [scripts/seed.js](../Backend/scripts/seed.js) | Creates sample users, bills, payments, expenses | [src/seed.js:48-151](../Backend/src/seed.js#L48) |
| Web page | [Frontend/](../Frontend) | Login, menus per role, all screens | Menus [public/app.js:784-791](../Frontend/app.js#L784) |

### 2.3 How a request is handled

[src/app.js:619-653](../Backend/src/app.js#L619):

1. A path that does not start with `/api/` is served as a static file from `public/`. Only GET and HEAD are allowed. The resolved path must stay inside `public/` ([src/app.js:84-101](../Backend/src/app.js#L84)).
2. API paths are matched against the route table. If no route matches the method, the answer is 405 (wrong method) or 404 (unknown path) ([src/app.js:625-634](../Backend/src/app.js#L625)).
3. The `sid` cookie is looked up in the `sessions` table ([src/app.js:655](../Backend/src/app.js#L655), [src/auth.js:28-35](../Backend/src/auth.js#L28)).
4. The user's role is checked against the route's allowed roles: 401 if not logged in, 403 if the role is not allowed ([src/app.js:656-660](../Backend/src/app.js#L656)).
5. Non-GET requests must be `application/json` (else 415) and at most 1 MB ([src/app.js:662-669](../Backend/src/app.js#L662), [src/app.js:65](../Backend/src/app.js#L65)).
6. The handler runs, and the result is returned as JSON ([src/app.js:670-671](../Backend/src/app.js#L670)).
7. Known errors return their status and message. Unexpected errors are written to the console and return 500 "Something went wrong" ([src/app.js:674-680](../Backend/src/app.js#L674)).

### 2.4 API catalogue

All routes are in [src/app.js](../Backend/src/app.js). "Resident" means Member, Chairman or Secretary ([src/app.js:28](../Backend/src/app.js#L28)).

| # | Method | Path | Allowed roles | Purpose | Line |
|---|---|---|---|---|---|
| 1 | POST | /api/login | anyone | Log in, set session cookie | [125](../Backend/src/app.js#L125) |
| 2 | POST | /api/password-reset/request | anyone | Request a recovery code by username | [137](../Backend/src/app.js#L137) |
| 3 | POST | /api/password-reset/complete | anyone | Reset password with a valid recovery code | [172](../Backend/src/app.js#L172) |
| 4 | POST | /api/logout | anyone | End session | [204](../Backend/src/app.js#L204) |
| 5 | GET | /api/me | any logged-in | Current user and society name | [210](../Backend/src/app.js#L210) |
| 6 | POST | /api/me/password | any logged-in | Change own password | [src/app.js](../Backend/src/app.js#L687) |
| 7 | GET | /api/users | Admin | List users | [145](../Backend/src/app.js#L145) |
| 8 | POST | /api/users | Admin | Add user | [187](../Backend/src/app.js#L187) |
| 9 | PUT | /api/users/:id | Admin | Edit, deactivate, reset password | [201](../Backend/src/app.js#L201) |
| 10 | GET | /api/settings | Admin | Read settings (email password blanked) | [225](../Backend/src/app.js#L225) |
| 11 | POST | /api/settings/test-email | Admin | Send a test email | [227](../Backend/src/app.js#L227) |
| 12 | PUT | /api/settings | Admin | Save settings | [240](../Backend/src/app.js#L240) |
| 13 | GET | /api/finance/dues | Chairman, Secretary | List bills (filter by month, status) | [284](../Backend/src/app.js#L284) |
| 14 | POST | /api/finance/dues/generate | Chairman, Secretary | Create a month's bills | [290](../Backend/src/app.js#L290) |
| 15 | GET | /api/finance/payments | Chairman, Secretary | Latest 200 payments with receipt numbers | [301](../Backend/src/app.js#L301) |
| 16 | POST | /api/finance/payments | Chairman, Secretary | Record a payment | [311](../Backend/src/app.js#L311) |
| 17 | GET | /api/finance/expenses | Chairman, Secretary | Latest 500 expenses | [330](../Backend/src/app.js#L330) |
| 18 | POST | /api/finance/expenses | Chairman, Secretary | Add an expense | [357](../Backend/src/app.js#L357) |
| 19 | GET | /api/finance/summary | Chairman, Secretary | Financial health for a period (max 36 months) | [381](../Backend/src/app.js#L381) |
| 20 | POST | /api/finance/reports | Chairman, Secretary | Publish a report and a notice | [386](../Backend/src/app.js#L386) |
| 21 | GET | /api/reports | any logged-in | Published reports | [403](../Backend/src/app.js#L403) |
| 22 | GET | /api/finance/defaulters | Chairman, Secretary | Defaulters with reminder previews | [412](../Backend/src/app.js#L412) |
| 23 | POST | /api/finance/reminders/group | Chairman, Secretary | Group reminder | [420](../Backend/src/app.js#L420) |
| 24 | POST | /api/finance/reminders/individual | Chairman, Secretary | One-to-one reminder | [429](../Backend/src/app.js#L429) |
| 25 | GET | /api/finance/reminders | Chairman, Secretary | Reminder log (latest 200) | [437](../Backend/src/app.js#L437) |
| 26 | GET | /api/my/dues | Resident | Own bills and totals | [445](../Backend/src/app.js#L445) |
| 27 | GET | /api/my/notices | Resident | Group + own notices (latest 100) | [456](../Backend/src/app.js#L456) |
| 28 | GET | /api/my/payment-info | Resident | Society bank details | [520](../Backend/src/app.js#L520) |
| 29 | GET | /api/my/submissions | Resident | Own reported transfers | [522](../Backend/src/app.js#L522) |
| 30 | POST | /api/my/payments | Resident | Report a bank transfer (UTR) | [524](../Backend/src/app.js#L524) |
| 31 | GET | /api/finance/submissions | Chairman, Secretary | Reported transfers (latest 200) | [545](../Backend/src/app.js#L545) |
| 32 | POST | /api/finance/submissions/:id/confirm | Chairman, Secretary | Confirm transfer, create payment | [561](../Backend/src/app.js#L561) |
| 33 | POST | /api/finance/submissions/:id/reject | Chairman, Secretary | Reject with a reason | [577](../Backend/src/app.js#L577) |
| 34 | GET | /api/my/receipts | Resident | Own receipts | [586](../Backend/src/app.js#L586) |
| 35 | GET | /api/receipts/:id/pdf | Resident | Download a receipt; Members only their own, Chairman/Secretary any | [595](../Backend/src/app.js#L595), check at [603](../Backend/src/app.js#L603) |

### 2.5 Key flows

**Online payment (bank transfer)**

1. The resident sees the society bank details; payment is only possible once account name, number and IFSC are set ([src/app.js:465-468](../Backend/src/app.js#L465), [src/app.js:525](../Backend/src/app.js#L525)).
2. The resident reports amount, date and UTR. The UTR must be 6-30 letters/digits and not already used ([src/app.js:534-538](../Backend/src/app.js#L534)). A `payment_submissions` row with status `pending` is created ([src/app.js:539-540](../Backend/src/app.js#L539)).
3. An email goes to active Secretaries other than the payer. If there are none, it goes to the Chairman. The result is stored in `notify_status` ([src/app.js:487-518](../Backend/src/app.js#L487)).
4. While the transfer is pending, the bill shows "verification in progress" and is left out of the defaulter list and automatic reminders ([src/finance.js:25](../Backend/src/finance.js#L25), [src/finance.js:55](../Backend/src/finance.js#L55), [src/scheduler.js:28-36](../Backend/src/scheduler.js#L28)).
5. On **Confirm**, a `payments` row (mode Bank Transfer, reference = UTR) is created and linked in one transaction ([src/app.js:567-573](../Backend/src/app.js#L567)). The receipt is then available. On **Reject**, a reason is required ([src/app.js:579](../Backend/src/app.js#L579)).

**Automatic reminders** ([src/scheduler.js](../Backend/src/scheduler.js))

- **When it checks:** on start-up and then every hour ([src/scheduler.js:81-93](../Backend/src/scheduler.js#L81), [server.js:19](../Backend/server.js#L19)). Nothing happens before the 5th of the month ([src/scheduler.js:39](../Backend/src/scheduler.js#L39)).
- **Who gets a reminder:**
  - Monthly payers, for the current month.
  - 6-monthly payers, but only in April and October, for the next 6 months ([src/scheduler.js:13](../Backend/src/scheduler.js#L13), [src/scheduler.js:41-44](../Backend/src/scheduler.js#L41)).
  - Only active residents, and only if they still owe for that period ([src/scheduler.js:55-61](../Backend/src/scheduler.js#L55)).
- **Only once per month:** each run is recorded in `auto_reminder_runs` and never repeated ([src/scheduler.js:54](../Backend/src/scheduler.js#L54)). If the app was not running on the 5th, the run happens the next time it runs that month ([src/scheduler.js:6-7](../Backend/src/scheduler.js#L6)).

**Publishing financial health** — the figures are calculated and stored as a JSON snapshot together with a notice to all residents, in one transaction ([src/app.js:386-401](../Backend/src/app.js#L386)). The snapshot does not change afterwards.

### 2.6 Security architecture

| Area | What the code does | Reference |
|---|---|---|
| Passwords | scrypt with a random 16-byte salt; compared in constant time | [src/auth.js:6-18](../Backend/src/auth.js#L6) |
| Password rule | 6-128 characters; changing a password requires the current password | [src/app.js](../Backend/src/app.js) |
| Forgotten password | 12-digit one-time recovery code emailed to the account's registered address; expires in 15 minutes, limited to five attempts, and invalidated after use | [src/app.js](../Backend/src/app.js) |
| Sessions | Random 32-byte token, 8 hours, stored in the `sessions` table; expired rows removed at each login | [src/auth.js:20-26](../Backend/src/auth.js#L20) |
| Cookie | `HttpOnly; SameSite=Strict; Path=/` | [src/app.js:132](../Backend/src/app.js#L132) |
| Session invalidation | On password reset, deactivation or role change | [src/app.js:213](../Backend/src/app.js#L213) |
| Authorisation | Every API route declares its allowed roles; checked centrally | [src/app.js:656-660](../Backend/src/app.js#L656) |
| Cross-site requests (CSRF) | Non-GET requests must be JSON, plus the SameSite cookie | [src/app.js:664-667](../Backend/src/app.js#L664) |
| Browser protections | Content-Security-Policy (only own scripts/styles), X-Frame-Options DENY, nosniff, no referrer | [src/app.js:33-38](../Backend/src/app.js#L33) |
| Page injection (XSS) | The web page builds all content with DOM text nodes, not HTML strings | [public/app.js:7-24](../Frontend/app.js#L7) |
| File access | Static files limited to the `public/` folder | [src/app.js:91-94](../Backend/src/app.js#L91) |
| Request size | Body limited to 1 MB | [src/app.js:65](../Backend/src/app.js#L65) |
| Network exposure | Listens on 127.0.0.1 only, unless `HOST` is changed (the Render set-up uses `HOST=0.0.0.0`) | [server.js:13-15](../Backend/server.js#L13), [render.yaml](../render.yaml) |
| Login attempts | After 10 wrong passwords for one username from one address, logins are refused (429) for 15 minutes; other users are not affected | [src/app.js:117-119](../Backend/src/app.js#L117), [src/app.js:159-197](../Backend/src/app.js#L159) |
| Session cookie on HTTPS | `Secure` flag added when `COOKIE_SECURE=true` (set in the Render set-up) | [src/app.js:126-132](../Backend/src/app.js#L126) |
| Admin lock-out | An Admin cannot remove their own admin role or deactivate themselves | [src/app.js:206-208](../Backend/src/app.js#L206) |
| Email password | Never sent back to the browser | [src/app.js:318-324](../Backend/src/app.js#L318) |
| Email password at rest | Stored encrypted with AES-256-GCM (`enc:v1:…`, random IV per save, tamper-checked). The key `SETTINGS_ENCRYPTION_KEY` lives in `Backend\.env`, not in the database or the repository, and is created on first start. A plain-text value from an older version is encrypted at start-up. | [src/secrets.js](../Backend/src/secrets.js), [src/app.js:118-139](../Backend/src/app.js#L118), [server.js:8-9](../Backend/server.js#L8) |
| Login passwords at rest | One-way salted scrypt hashes (cannot be turned back into the password) | [src/auth.js:6-18](../Backend/src/auth.js#L6) |

Security gaps found:

- **HTTPS comes from the hosting service.** The app itself speaks plain HTTP ([src/app.js:2](../Backend/src/app.js#L2)). On this computer that is acceptable because it listens on 127.0.0.1 only; on Render, HTTPS is provided in front of the app and the cookie gets the `Secure` flag ([render.yaml](../render.yaml)).
- **Login-attempt limit is kept in memory:** it resets when the app restarts and is per app instance ([src/app.js:159-197](../Backend/src/app.js#L159)).
- **Encryption key next to the data:** the email password is encrypted, but its key is in `Backend\.env` on the same computer ([src/secrets.js](../Backend/src/secrets.js)). A copy of the database alone does not reveal the password; a copy of both the database and `Backend\.env` does. Back up `Backend\.env` with the database: without the key the email password must be entered again.
- **Session tokens are stored as-is** in `sessions.token` ([src/auth.js:24](../Backend/src/auth.js#L24)). A copy of the database file allows using a still-valid session.
- **NOT FOUND:** encryption of the database file.
- **NOT FOUND:** an audit log table. Who-did-what is only kept in the columns `recorded_by`, `reviewed_by`, `published_by` and `sent_by` ([src/db.js:47](../Backend/src/db.js#L47), [57](../Backend/src/db.js#L57), [69](../Backend/src/db.js#L69), [79](../Backend/src/db.js#L79), [94](../Backend/src/db.js#L94)).

### 2.7 Design decisions found in the code

- **Money:** stored as whole paise (integer) to avoid rounding errors ([src/db.js:29](../Backend/src/db.js#L29), [src/util.js:11-19](../Backend/src/util.js#L11)).
- **Collection rate:** never shown as 100% while anything is pending ([src/finance.js:122-128](../Backend/src/finance.js#L122)).
- **Receipt number:** `R-` followed by the 6-digit payment id ([src/receipt.js:6-8](../Backend/src/receipt.js#L6)).
- **Dates:**
  - "Today" (due dates, overdue checks) uses the computer's local date ([src/util.js:25-28](../Backend/src/util.js#L25)).
  - Timestamps such as `created_at` and `sent_at` are stored by SQLite in UTC ([src/db.js:15](../Backend/src/db.js#L15)).
  - The web page converts those UTC timestamps to local time for display ([public/app.js:54-60](../Frontend/app.js#L54)).
- **Database access:** synchronous (`DatabaseSync`), so one slow query holds up other requests ([src/db.js:2](../Backend/src/db.js#L2)). This suits a single-society, single-computer setup.
- **List limits:**
  - payments: 200 rows ([src/app.js:308](../Backend/src/app.js#L308))
  - expenses: 500 rows ([src/app.js:335](../Backend/src/app.js#L335))
  - reminder log: 200 rows ([src/app.js:441](../Backend/src/app.js#L441))
  - notices: 100 rows ([src/app.js:461](../Backend/src/app.js#L461))
  - transfers: 200 rows ([src/app.js:477](../Backend/src/app.js#L477))
  - **NOT FOUND:** paging to see older rows.
- **Auto-refresh:** the Financial Health and Payment Verification pages reload their data every 30 seconds ([public/app.js:185-192](../Frontend/app.js#L185)).

---

## 3. Application Tooling

### 3.1 Runtime and libraries

| Item | Detail | Reference |
|---|---|---|
| Runtime | Node.js **22.13 or newer** | [package.json:7-9](../Backend/package.json#L7) |
| Version tested | Node.js v25.9.0 on Windows 11 (build 26300) | [Test_result_and_Summary/00_Test_Summary.md](../Test_result_and_Summary/00_Test_Summary.md) |
| Third-party packages | **None.** `package.json` has no `dependencies`; there is no `package-lock.json` and no `node_modules` folder | [package.json](../Backend/package.json) |
| Web server | `node:http` | [src/app.js:2](../Backend/src/app.js#L2) |
| Database | SQLite via `node:sqlite` (`DatabaseSync`) | [src/db.js:2](../Backend/src/db.js#L2) |
| Cryptography | `node:crypto` (scrypt, random tokens) | [src/auth.js:2](../Backend/src/auth.js#L2) |
| Email | `node:net` and `node:tls` (own SMTP client) | [src/mailer.js:4-6](../Backend/src/mailer.js#L4) |
| PDF | Own generator, standard Helvetica fonts. Because these fonts have no ₹ sign, receipts print "Rs." | [src/receipt.js:1-3](../Backend/src/receipt.js#L1), [src/receipt.js:70](../Backend/src/receipt.js#L70) |
| Front end | Plain JavaScript, HTML and CSS; no framework and no build step | [public/index.html](../Frontend/index.html), [public/app.js](../Frontend/app.js) |

### 3.2 Commands (npm scripts)

[package.json:10-16](../Backend/package.json#L10)

| Command | What it does | Data affected |
|---|---|---|
| `npm start` | Starts the app (`node server.js`) | Uses `Backend\data\society.db` |
| `npm run seed` | **Deletes** the database and creates sample data ([scripts/seed.js:2](../Backend/scripts/seed.js#L2), [scripts/seed.js:10](../Backend/scripts/seed.js#L10)) | **Erases `Backend\data\society.db`** |
| `npm test` | Runs the 32 automated test cases (`node --test`) | Temporary databases only |
| `npm run test:ui` | Runs the 77 browser checks in headless Edge/Chrome ([scripts/ui-check.js](../Backend/scripts/ui-check.js)) | Temporary database only ([scripts/ui-check.js:295-300](../Backend/scripts/ui-check.js#L295)) |
| `npm run test:report` | Runs both and writes `Test_result_and_Summary\` ([scripts/test-report.js](../Backend/scripts/test-report.js)) | Temporary databases only |

### 3.3 Environment variables

| Variable | Default | Used by |
|---|---|---|
| `PORT` | 3000 | [server.js:7](../Backend/server.js#L7) |
| `HOST` | 127.0.0.1 | [server.js:8](../Backend/server.js#L8) |
| `DB_FILE` | `Backend\data\society.db` | [server.js:9](../Backend/server.js#L9), [scripts/seed.js:8](../Backend/scripts/seed.js#L8) |
| `BROWSER_PATH` | Edge/Chrome in the usual folders | [scripts/ui-check.js:24-34](../Backend/scripts/ui-check.js#L24) |
| `TEST_CATALOG_DIR` | not set | Set by the test report only ([test/support/testcase.js:22](../Backend/test/support/testcase.js#L22)) |

### 3.4 Testing tools

- **Automated tests:** `node:test`. There are 32 documented test cases in [test/app.test.js](../Backend/test/app.test.js), [test/features.test.js](../Backend/test/features.test.js) and [test/payments.test.js](../Backend/test/payments.test.js). They use a fake email server to test sending ([test/payments.test.js](../Backend/test/payments.test.js)).
- **Browser checks:** [scripts/ui-check.js](../Backend/scripts/ui-check.js) drives headless Microsoft Edge (or Chrome) through the Chrome DevTools Protocol.
- **Latest report:** 32/32 automated test cases and 77/77 browser checks passed on 12 Oct 2026 ([Test_result_and_Summary/00_Test_Summary.md](../Test_result_and_Summary/00_Test_Summary.md)).

### 3.5 Tooling NOT FOUND

- **NOT FOUND:** version control. There is no `.git` folder in the project. (Observation outside the project files: the `git` command was not available on this computer when the project was built.)
- **NOT FOUND:** linter or formatter configuration (ESLint, Prettier).
- **NOT FOUND:** continuous integration pipeline.
- **NOT FOUND:** container or service definition (Docker, Windows service, PM2).
- **NOT FOUND:** application log files. The only logging is to the console ([src/app.js:678](../Backend/src/app.js#L678), [src/scheduler.js:84-86](../Backend/src/scheduler.js#L84), [server.js:18](../Backend/server.js#L18)).

---

## 4. User Guide

### 4.1 Opening the application

1. Start the app (see [SOP-02](#sop-02--start-and-stop-the-application)).
2. Open **http://127.0.0.1:3000** in a browser on the same computer ([server.js:7-8](../Backend/server.js#L7)).
3. Log in.

The sample logins below exist only after `npm run seed` ([README.md](../README.md), [src/seed.js:8-28](../Backend/src/seed.js#L8)):

| Role | Username | Password |
|---|---|---|
| Admin | admin | value of `SEED_ADMIN_PASSWORD` in `Backend\.env` |
| Chairman (flat A-201) | chairman | value of `SEED_CHAIRMAN_PASSWORD` |
| Secretary (flat B-201) | secretary | value of `SEED_SECRETARY_PASSWORD` |
| Members | a101, a102, a103, a104, b101, b102, b103, b104, c101, c102 | value of `SEED_MEMBER_PASSWORD` |

The passwords are not stored in the code or the documentation. `npm run seed` reads them from `Backend\.env` (copy `Backend\.env.example` and fill it in; the file is never committed) and refuses to run if any is missing.

A session lasts 8 hours; after that you are asked to log in again ([src/auth.js:4](../Backend/src/auth.js#L4), [public/app.js:26-41](../Frontend/app.js#L26)).

![Login](images/01-login.png)

### 4.2 Menus by role

[public/app.js:784-791](../Frontend/app.js#L784)

| Role | Menu |
|---|---|
| Member | My Maintenance · Notices · Financial Reports |
| Chairman / Secretary | Financial Health · Payment Verification · Dues & Payments · Expenses · Defaulters & Reminders · Reminder Log · Published Reports · *My flat:* My Maintenance · My Notices |
| Admin | Users · Site Settings |

All roles can select **Change password** in the top bar. Enter the current password and a new password (6-128 characters) twice. Other sessions for that account are signed out.

On the login page, click **Forgot password?**, enter the username, and check the account's registered email for a 12-digit code. Enter the code and choose a new password within 15 minutes. Codes allow at most five attempts and work once. This requires SMTP email to be configured and a valid email on the account. If SMTP is not configured, the page says so; if no code arrives, check the saved email and use **Send test email** in Site Settings, or ask an Admin to reset the password.

### 4.3 Members

**My Maintenance** ([public/app.js:241-332](../Frontend/app.js#L241)) shows:
- total pending, overdue amount, and months not fully paid
- the latest financial report
- every bill, with its status
- your online payments
- your receipts

![Member dashboard](images/10-member-my-maintenance.png)

Bill status meanings ([src/finance.js:23-25](../Backend/src/finance.js#L23), [public/app.js:146-156](../Frontend/app.js#L146)):

| Status | Meaning |
|---|---|
| Paid | Nothing pending |
| Partial | Part paid |
| Unpaid | Nothing paid |
| Overdue | Pending after the due date |
| Payment verification in progress | You reported a bank transfer; the Secretary has not checked it yet |

**Paying by net banking** ([public/app.js:249-290](../Frontend/app.js#L249)):

1. Click **Pay** on an unpaid bill. The society bank account, IFSC, amount and suggested remark are shown.
2. Transfer the money from your own bank's net banking.
3. Enter the amount, transfer date and the **UTR** (6-30 letters/digits), then click **Submit for verification**.
4. The bill shows **Payment verification in progress** until the Secretary confirms it. Then it shows **Paid** and the receipt can be downloaded. If the transfer is rejected, the reason is shown and you can submit again.

![Pay dialog](images/14-member-pay-dialog.png)

**Receipts:** click **Download PDF** in **My Receipts**. For an online payment, the link is also in **My Online Payments** once it is verified ([public/app.js:317-320](../Frontend/app.js#L317)). The receipt shows the UTR, UPI transaction number or cheque number for that payment ([src/receipt.js:54-64](../Backend/src/receipt.js#L54)).

![Online payment receipt](images/16-member-online-payment-receipt.png)

**Notices:** group reminders, personal reminders, automatic reminders and notices of published reports ([src/app.js:456-462](../Backend/src/app.js#L456)).

**Financial Reports:** reports published by the Chairman or Secretary ([public/app.js:343-360](../Frontend/app.js#L343)).

![Financial reports](images/12-member-financial-reports.png)

### 4.4 Chairman and Secretary

**Financial Health** ([public/app.js:361-412](../Frontend/app.js#L361)):
- **Latest payments & receipts:** updates automatically.
- **Chosen period:** collection figures for the months you pick.
- **Money in and out:** received, expenses and net for that period.
- **Overall position today:** cash balance, total outstanding, flats with overdue dues.
- **Publish to members…:** publishes the report and puts a notice on every resident's Notices page.

![Financial health](images/20b-dashboard-latest-payments.png)

**Payment Verification** ([public/app.js:586-653](../Frontend/app.js#L586)):
1. Check each reported transfer against the society bank statement.
2. Click **Confirm** (the bill is marked paid and the receipt is created) or **Reject** with a reason.

Your own transfers cannot be verified by you; the other committee member must do it ([public/app.js:628](../Frontend/app.js#L628)).

![Payment verification](images/28-verification.png)

**Dues & Payments** ([public/app.js:413-493](../Frontend/app.js#L413)):
- **Generate maintenance bills:** creates the month's bills for every active resident. It is safe to repeat; existing bills are skipped ([src/app.js:296-298](../Backend/src/app.js#L296)).
- **Record payment:** choose the mode, then enter the matching number. A UTR is required for Bank Transfer, a UPI transaction number for UPI, and a 6-digit cheque number for Cheque. For Cash the number is optional ([src/app.js:340-355](../Backend/src/app.js#L340)).

![Dues and payments](images/22-dues-payments.png)

**Expenses** ([public/app.js:494-536](../Frontend/app.js#L494)):
- Enter the payment date, category, **paid to**, amount and mode.
- Enter the matching number: UTR, UPI number, cheque number, or **cash memo number** for cash (required for cash).
- The Secretary keeps the original paper cash memo ([public/app.js:532](../Frontend/app.js#L532)).

![Expenses](images/24-expenses.png)

**Defaulters & Reminders** ([public/app.js:537-585](../Frontend/app.js#L537)):
- A **one-to-one reminder** goes to one defaulter.
- A **group reminder** lists all defaulters and goes to all residents.

![Defaulters](images/25-defaulters.png)

**Reminder Log** lists all reminders. Automatic ones show "Automatic" as the sender ([public/app.js:654-665](../Frontend/app.js#L654)).

### 4.5 Admin

**Users** ([public/app.js:666-722](../Frontend/app.js#L666)):
- Add a user, or edit name, role, flat, payment option (Monthly or 6-monthly), phone, email and active status.
- Reset a password.
- A flat is required for members, the chairman and the secretary, and a flat can belong to only one active person ([src/app.js:161-183](../Backend/src/app.js#L161)).

![Users](images/30-admin-users.png)

**Site Settings** ([public/app.js:723-783](../Frontend/app.js#L723)):
- society name, address, currency
- monthly amount and due day (1-28)
- wording of all reminder messages
- the **society bank account** (needed before members can pay online)
- **email server** settings, and **Send test email**

![Settings](images/32-admin-settings.png)

---

## 5. Data Model and ER Diagram

### 5.1 Overview

- **Engine and file:** SQLite, one file, default `Backend\data\society.db` ([server.js:9](../Backend/server.js#L9)).
- **Size:** 11 tables, 3 extra indexes (live inspection on 13 Oct 2026).
- **Tables created automatically:** at every start, with `CREATE TABLE IF NOT EXISTS` ([src/db.js:160-164](../Backend/src/db.js#L160)).
- **Foreign keys enforced:** switched on for every connection ([src/db.js:162](../Backend/src/db.js#L162)).
- **Journal mode:** `delete`, the SQLite default (live inspection). The whole database is one file while the app is stopped.
- **Money:** stored in **paise** (integer). ₹2,500.00 is stored as 250000 ([src/db.js:29](../Backend/src/db.js#L29), [src/util.js:11-19](../Backend/src/util.js#L11)).
- **Dates:** text — `YYYY-MM` for months, `YYYY-MM-DD` for dates, `YYYY-MM-DD HH:MM:SS` (UTC) for timestamps ([src/util.js:34-42](../Backend/src/util.js#L34)).

### 5.2 ER diagram

![ER diagram](diagrams/er-diagram.png)

*Figure 2 — Entity-relationship diagram generated from the real schema by [tools/generate-diagrams.js](tools/generate-diagrams.js). Source: [diagrams/er-diagram.mmd](diagrams/er-diagram.mmd) (also as [SVG](diagrams/er-diagram.svg)).*

How to read it:
- `||` means exactly one. It is used where the foreign-key column is NOT NULL.
- `|o` means zero or one. It is used where the foreign-key column may be empty.
- `o{` means zero or many.
- Each line is labelled with the foreign-key column.

`settings` and `auto_reminder_runs` have no relationships.

### 5.3 Relationships

| Child table.column | Parent | Required | Meaning | Reference |
|---|---|---|---|---|
| sessions.user_id | users.id | Yes (deleted with user) | Login session of a user | [src/db.js:20](../Backend/src/db.js#L20) |
| dues.user_id | users.id | Yes | Bill belongs to a resident | [src/db.js:32](../Backend/src/db.js#L32) |
| payments.due_id | dues.id | Yes | Payment is against one bill | [src/db.js:42](../Backend/src/db.js#L42) |
| payments.recorded_by | users.id | No | Who recorded / verified it | [src/db.js:47](../Backend/src/db.js#L47) |
| expenses.recorded_by | users.id | No | Who recorded the expense | [src/db.js:57](../Backend/src/db.js#L57) |
| financial_reports.published_by | users.id | No | Who published | [src/db.js:69](../Backend/src/db.js#L69) |
| reminders.user_id | users.id | No (empty = group reminder) | Recipient of a one-to-one reminder | [src/db.js:77](../Backend/src/db.js#L77) |
| reminders.sent_by | users.id | No (empty = automatic) | Sender | [src/db.js:79](../Backend/src/db.js#L79) |
| payment_submissions.due_id | dues.id | Yes | Bill being paid | [src/db.js:87](../Backend/src/db.js#L87) |
| payment_submissions.user_id | users.id | Yes | Resident who reported it | [src/db.js:88](../Backend/src/db.js#L88) |
| payment_submissions.reviewed_by | users.id | No | Who confirmed / rejected | [src/db.js:94](../Backend/src/db.js#L94) |
| payment_submissions.payment_id | payments.id | No (set on confirm) | Payment created on confirmation | [src/db.js:97](../Backend/src/db.js#L97) |

### 5.4 Table dictionary

**users** — every person who can log in ([src/db.js:5-16](../Backend/src/db.js#L5), [src/db.js:150-152](../Backend/src/db.js#L150))

| Column | Type | Rules | Description |
|---|---|---|---|
| id | INTEGER | PK, auto | |
| username | TEXT | NOT NULL, UNIQUE, case-insensitive | 3-32 letters/digits/`._-` ([src/app.js:153](../Backend/src/app.js#L153)) |
| password_hash | TEXT | NOT NULL | `salt:hash` (scrypt) ([src/auth.js:9](../Backend/src/auth.js#L9)) |
| full_name | TEXT | NOT NULL | |
| role | TEXT | admin / chairman / secretary / member | |
| flat_no | TEXT | required for residents ([src/app.js:162](../Backend/src/app.js#L162)) | |
| phone, email | TEXT | optional | email used for Secretary notifications |
| active | INTEGER | 1 / 0, default 1 | inactive users cannot log in |
| created_at | TEXT | UTC timestamp | |
| payment_plan | TEXT | monthly / half_yearly, default monthly | added by migration ([src/db.js:150-152](../Backend/src/db.js#L150)) |

**sessions** — logged-in sessions ([src/db.js:18-22](../Backend/src/db.js#L18)): `token` (PK, 64 hex characters), `user_id` (FK, cascade delete), `expires_at` (milliseconds since 1970).

**settings** — key/value configuration ([src/db.js:24-27](../Backend/src/db.js#L24)); keys and defaults in §5.5.

**dues** — monthly bills ([src/db.js:30-38](../Backend/src/db.js#L30))

| Column | Type | Rules | Description |
|---|---|---|---|
| id | INTEGER | PK | |
| user_id | INTEGER | FK users, NOT NULL | resident |
| period | TEXT | NOT NULL, `YYYY-MM` | month billed |
| amount | INTEGER | > 0 | paise |
| due_date | TEXT | NOT NULL | period + due day ([src/app.js:294](../Backend/src/app.js#L294)) |
| created_at | TEXT | UTC | |
| | | UNIQUE (user_id, period) | one bill per resident per month |

**payments** — money received against a bill ([src/db.js:40-49](../Backend/src/db.js#L40))

| Column | Type | Rules | Description |
|---|---|---|---|
| id | INTEGER | PK | also the receipt number (R-000123) |
| due_id | INTEGER | FK dues, NOT NULL | |
| amount | INTEGER | > 0 | paise; cannot exceed what is pending ([src/app.js:318](../Backend/src/app.js#L318)) |
| paid_on | TEXT | NOT NULL | not in the future ([src/app.js:320](../Backend/src/app.js#L320)) |
| mode | TEXT | NOT NULL | Cash / UPI / Cheque / Bank Transfer ([src/app.js:30](../Backend/src/app.js#L30)) |
| reference | TEXT | | UTR / UPI transaction no. / 6-digit cheque no.; optional for Cash ([src/app.js:340-355](../Backend/src/app.js#L340)) |
| recorded_by | INTEGER | FK users | |
| created_at | TEXT | UTC | |

**expenses** — money paid out ([src/db.js:51-59](../Backend/src/db.js#L51), [src/db.js:153-157](../Backend/src/db.js#L153))

| Column | Type | Rules | Description |
|---|---|---|---|
| id | INTEGER | PK | |
| spent_on | TEXT | NOT NULL | payment date |
| category | TEXT | NOT NULL | e.g. Security, Housekeeping |
| description | TEXT | | |
| amount | INTEGER | > 0 | paise |
| recorded_by | INTEGER | FK users | |
| created_at | TEXT | UTC | |
| paid_to | TEXT | required by the API ([src/app.js:361](../Backend/src/app.js#L361)) | payee; added by migration |
| payment_mode | TEXT | required by the API ([src/app.js:364](../Backend/src/app.js#L364)) | Bank Transfer / UPI / Cheque / Cash; added by migration |
| reference | TEXT | required by the API ([src/app.js:365](../Backend/src/app.js#L365)) | UTR / cheque no. / cash memo no.; added by migration |

The last three expense columns were added by a migration. That is why they appear after `created_at`, and why the database itself allows them to be empty. Required values are enforced by the API only.

**financial_reports** — published snapshots ([src/db.js:62-71](../Backend/src/db.js#L62)): `title`, `period_from`, `period_to`, `summary` (JSON of the financial health at publishing time), `notes`, `published_by`, `published_at`.

**reminders** — all notices ([src/db.js:74-81](../Backend/src/db.js#L74)):
- `kind`: `group` (all residents) or `individual` (one resident in `user_id`)
- `message`
- `sent_by`: empty for automatic reminders
- `sent_at`

**payment_submissions** — reported bank transfers ([src/db.js:85-99](../Backend/src/db.js#L85)):
- `status`: pending / confirmed / rejected
- `reference`: the UTR
- `review_note`: the reason for a rejection
- `payment_id`: the payment created on confirmation
- `notify_status`: the result of the email

**auto_reminder_runs** — one row per automatic reminder run ([src/db.js:103-107](../Backend/src/db.js#L103)):
- `run_key`: e.g. `monthly:2026-10`
- `sent`: number of reminders sent
- `ran_at`

**Indexes** ([src/db.js:100](../Backend/src/db.js#L100), [src/db.js:109-110](../Backend/src/db.js#L109)): `payment_submissions(due_id, status)`, `payments(due_id)`, `dues(period)`.

### 5.5 Settings keys

[src/db.js:113-139](../Backend/src/db.js#L113). Missing keys are added with these defaults at start-up ([src/db.js:165-166](../Backend/src/db.js#L165)).

| Key | Default | Notes |
|---|---|---|
| society_name, society_address | "My Housing Society", empty | |
| currency_symbol | ₹ | |
| monthly_maintenance | 2500 | rupees (stored as text) |
| due_day | 10 | 1-28 ([src/app.js:252](../Backend/src/app.js#L252)) |
| reminder_group_template, reminder_individual_template | text | placeholders listed on the Settings page |
| reminder_auto_monthly_template, reminder_auto_half_yearly_template | text | automatic reminders |
| bank_account_name, bank_account_number, bank_ifsc, bank_name | empty | online payment needs the first three |
| smtp_host, smtp_port, smtp_security, smtp_user, smtp_from | empty, 465, ssl, empty, empty | email server |
| smtp_password | empty | stored encrypted (AES-256-GCM, key in `Backend\.env`; see §2.6) |

### 5.6 Values calculated, not stored

| Value | Rule | Reference |
|---|---|---|
| Pending | bill amount − payments | [src/finance.js:11-27](../Backend/src/finance.js#L11) |
| Status | paid / partial / unpaid | [src/finance.js:23](../Backend/src/finance.js#L23) |
| Overdue | pending > 0 and due date passed | [src/finance.js:24](../Backend/src/finance.js#L24) |
| Defaulter | resident with an overdue bill not under verification | [src/finance.js:50-67](../Backend/src/finance.js#L50) |
| Financial health figures | billed, collected, pending, rate, received, expenses, net, cash balance, outstanding | [src/finance.js:109-170](../Backend/src/finance.js#L109) |
| Receipt number | `R-` + payment id | [src/receipt.js:6-8](../Backend/src/receipt.js#L6) |
| Balance on a receipt | bill − payments up to and including that one | [src/app.js:598](../Backend/src/app.js#L598) |

### 5.7 Data in the current database

Live inspection of `Backend\data\society.db` on 13 Oct 2026 (sample data from `npm run seed`):

| Table | Rows |
|---|---:|
| users | 13 |
| dues | 72 |
| payments | 67 |
| expenses | 27 |
| reminders | 8 |
| payment_submissions | 2 |
| financial_reports | 2 |
| auto_reminder_runs | 2 |
| sessions | 2 |
| settings | 19 |

### 5.8 Data lifecycle — NOT FOUND items

- Records are never deleted by the app. There is no DELETE route, and users are deactivated instead ([src/app.js:177](../Backend/src/app.js#L177)). Expired sessions are removed at login ([src/auth.js:23](../Backend/src/auth.js#L23)).
- **NOT FOUND:** archiving or retention period.
- **NOT FOUND:** a way to correct a wrongly entered payment or expense.
- **NOT FOUND:** encryption at rest, or a personal-data (privacy) policy.

---

## 6. Disaster Recovery Plan

### 6.1 What must be protected

| Asset | Where | Why it matters | Reference |
|---|---|---|---|
| **Database** | `Backend\data\society.db` (or `DB_FILE`) | Holds **all** data: users, bills, payments, receipts (rebuilt from payments), expenses, reminders, reports, settings including the bank account and email password | [server.js:9](../Backend/server.js#L9), [src/db.js:4-111](../Backend/src/db.js#L4) |
| Application code | `F:\AI\Test_Project` (`server.js`, `src\`, `public\`, `scripts\`, `package.json`) | Needed to run the app | [Appendix A](#appendix-a--files-reviewed) |
| Node.js runtime | installed on the computer | 22.13 or newer | [package.json:7-9](../Backend/package.json#L7) |
| Paper records | cash memos kept by the Secretary | Proof behind cash expenses | [public/app.js:532](../Frontend/app.js#L532) |
| Bank statement | society bank | Proof behind verified transfers | [src/app.js:515](../Backend/src/app.js#L515) |

Receipts are not stored as files. They are generated on demand from the `payments` table ([src/app.js:595-616](../Backend/src/app.js#L595)), so restoring the database restores every receipt.

### 6.2 Current state (what the project has today)

| Item | Finding |
|---|---|
| Backup of the database | **NOT FOUND.** No backup script, schedule or copy location exists in the project. |
| Off-site / second copy | **NOT FOUND** |
| Recovery Point Objective (how much data loss is acceptable) | **NOT FOUND.** Not defined anywhere. |
| Recovery Time Objective (how fast service must return) | **NOT FOUND.** Not defined anywhere. |
| Standby server / replication | **NOT FOUND.** Single process on a single computer ([server.js:16-20](../Backend/server.js#L16)). |
| Automatic restart after a crash | **NOT FOUND** (no service/PM2/Task Scheduler definition) |
| Monitoring / alerting | **NOT FOUND**. Errors go to the console only ([src/app.js:678](../Backend/src/app.js#L678)). |
| Version control of the code | **NOT FOUND** (no `.git`) |
| Disaster recovery test records | **NOT FOUND** |
| Dangerous command | `npm run seed` **deletes the database without asking** ([scripts/seed.js:10](../Backend/scripts/seed.js#L10)) |
| Built-in protection that helps recovery | Migrations run automatically at every start, so an older database copy is upgraded when opened ([src/db.js:148-168](../Backend/src/db.js#L148)). Tests never touch the real database ([test/app.test.js:17-25](../Backend/test/app.test.js#L17), [scripts/ui-check.js:295-300](../Backend/scripts/ui-check.js#L295)). |

### 6.3 Failure scenarios

| # | Scenario | Effect today | Recovery possible today? |
|---|---|---|---|
| D1 | Someone runs `npm run seed` on the real computer | All real data replaced by sample data ([scripts/seed.js:10-13](../Backend/scripts/seed.js#L10)) | Only if a copy of `society.db` exists — **no backup exists** |
| D2 | Disk failure / computer lost or stolen | App and all data lost | Only from a copy — **no backup exists** |
| D3 | Database file corrupted | App may fail to start or answer with errors | Only from a copy |
| D4 | App process stops (crash, window closed, PC restart) | Site unavailable; data already saved stays saved (each change is written immediately; multi-step changes use transactions, [src/db.js:176-186](../Backend/src/db.js#L176)) | Yes — start again ([SOP-02](#sop-02--start-and-stop-the-application)). Missed automatic reminders are caught up later in the same month ([src/scheduler.js:6-7](../Backend/src/scheduler.js#L6)). |
| D5 | Email server down or wrong password | Secretary not emailed; payment still recorded as pending; status shows the error ([src/app.js:517](../Backend/src/app.js#L517)) | Yes — Secretary sees pending items under Payment Verification. **NOT FOUND:** a "resend email" function. |
| D6 | Wrong payment/expense entered | Stays in the books | **NOT FOUND:** no correction function |
| D7 | Database file copied by someone else | They can read all data including the email password and active session tokens (§2.6) | Change the email password at the provider; reset user passwords (ends sessions, [src/app.js:213](../Backend/src/app.js#L213)) |

### 6.4 Recovery procedures the current code supports

These steps follow from how the code works. They only help once a copy of the database exists.

**R1 — Restore the database from a copy**
1. Stop the app ([SOP-02](#sop-02--start-and-stop-the-application)).
2. Replace `Backend\data\society.db` with the copy. Alternatively, set `DB_FILE` to the copy's path ([server.js:9](../Backend/server.js#L9)).
3. Start the app. Any missing tables, columns or settings are added automatically ([src/db.js:160-168](../Backend/src/db.js#L160)).
4. Log in and check the latest payments on **Financial Health**. Anything entered after the copy was taken must be re-entered, using the paper cash memos and the bank statement.

**R2 — Move the application to a new computer**
1. Install Node.js 22.13 or newer ([package.json:7-9](../Backend/package.json#L7)).
2. Copy the project folder, including `Backend\data\society.db`. No `npm install` is needed because there are no packages (§3.1).
3. Run `npm start`.

**R3 — Restart after a stop** — `npm start`. The server refuses to start if the database file is missing ([server.js:11-14](../Backend/server.js#L11)); in that case use R1, **not** `npm run seed`.

### 6.5 RECOMMENDATIONS (not implemented — need your decision)

Nothing in this section exists in the project.

1. **Agree RPO and RTO** with the committee, for example "lose at most one day of entries; back within one day".
2. **Daily backup copy of `Backend\data\society.db`:**
   - Stop the app before copying, or copy outside working hours. While the app is stopped, the database is a single file (journal mode `delete`, §5.1).
   - Keep the copies on a second device or in cloud storage.
   - Keep at least 30 days of copies.
3. **Protect the reset command.** For example, make `npm run seed` refuse to run when `Backend\data\society.db` already has data, unless a confirmation flag is given. Today it deletes without asking ([scripts/seed.js:10](../Backend/scripts/seed.js#L10)).
4. **Put the code under version control** (git) with an off-site copy.
5. **Run the app as a Windows service or scheduled task** so that it restarts by itself after a crash or reboot.
6. **Test a restore every quarter** using R1, and record the result.
7. **Store the email password more safely,** or use a dedicated mailbox with an app password that can be revoked.

---

## 7. Standard Operating Procedures

Each SOP lists the actual commands and screens; references show where the behaviour comes from.

### SOP-01 — First-time installation

1. Install Node.js 22.13 or newer ([package.json:7-9](../Backend/package.json#L7)). Check with `node --version`.
2. Copy the project folder to the computer.
3. Create the database with `npm run seed` ([README.md](../README.md)). This creates **sample** data ([src/seed.js:48-151](../Backend/src/seed.js#L48)).
4. Start the app with `npm start` and open http://127.0.0.1:3000.

**Clean set-up for real use:** when the database file does not exist and `ADMIN_INITIAL_PASSWORD` is set (10-128 characters), the server creates an **empty** database with one Admin user (`ADMIN_USERNAME`, default `admin`) and no sample data ([server.js:18-28](../Backend/server.js#L18), [src/setup.js](../Backend/src/setup.js)). An existing database is never overwritten. The Admin then adds the Chairman, Secretary and members on the Users page. `npm run seed` (sample data) is for this computer only.

### SOP-02 — Start and stop the application

- **Start:** in the project folder, run `npm start`. The console shows `Society Maintenance running at http://127.0.0.1:3000` ([server.js:18](../Backend/server.js#L18)), and automatic reminder runs are logged there ([src/scheduler.js:84-86](../Backend/src/scheduler.js#L84)).
- **Stop:** close the window, or press Ctrl+C in it.
  - **NOT FOUND:** a graceful shutdown handler.
  - Each saved change is already written to the database, so stopping does not lose saved data ([src/db.js:176-186](../Backend/src/db.js#L176)).
- **Different port or database:** set `PORT` / `DB_FILE` before starting ([server.js:7-9](../Backend/server.js#L7)).

### SOP-03 — Reset to sample data (testing only)

`npm run seed` — **deletes `Backend\data\society.db`** and recreates sample data ([scripts/seed.js:2](../Backend/scripts/seed.js#L2), [scripts/seed.js:10](../Backend/scripts/seed.js#L10)). Stop the app first. **Never run on a computer with real data.**

### SOP-04 — Monthly maintenance cycle (Chairman / Secretary)

1. **Before the 5th:** open **Dues & Payments → Generate maintenance bills** for the month ([src/app.js:290-299](../Backend/src/app.js#L290)).
   - **NOT FOUND:** automatic bill generation; it is a manual step.
   - The automatic reminder counts an unbilled month at the current monthly amount ([src/scheduler.js:28-36](../Backend/src/scheduler.js#L28)).
2. **On the 5th:** automatic reminders go out while the app is running ([src/scheduler.js:39](../Backend/src/scheduler.js#L39)). Check **Reminder Log** for "Automatic" entries.
3. **During the month:** record offline payments (SOP-05) and verify online payments (SOP-06).
4. **After the due day:** open **Defaulters & Reminders** and send reminders (SOP-08).

### SOP-05 — Record an offline payment (Chairman / Secretary)

1. Open **Dues & Payments**, find the bill, and click **Record payment**.
2. Enter the amount (no more than pending), the date (not in the future) and the mode ([src/app.js:317-321](../Backend/src/app.js#L317)).
3. Enter the proof number:

   | Mode | Number required |
   |---|---|
   | Bank Transfer | UTR |
   | UPI | UPI transaction number |
   | Cheque | 6-digit cheque number |
   | Cash | optional |

   ([src/app.js:340-355](../Backend/src/app.js#L340))
4. Save. The receipt appears in **Recent payments** and in the resident's **My Receipts**.

You cannot record a payment for your own flat; ask the other committee member ([src/app.js:314-316](../Backend/src/app.js#L314)).

### SOP-06 — Verify an online payment (Chairman / Secretary)

1. On receiving the email, or seeing the red count on **Payment Verification**, open that page ([public/app.js:794-803](../Frontend/app.js#L794)).
2. Find the transfer by UTR and amount in the society bank statement.
3. If found, click **Confirm**: the bill is marked paid and the receipt is created ([src/app.js:561-575](../Backend/src/app.js#L561)). If not found, click **Reject** and give a reason ([src/app.js:577-583](../Backend/src/app.js#L577)).

Your own transfer must be verified by the other committee member ([src/app.js:555-557](../Backend/src/app.js#L555)).

### SOP-07 — Record an expense (Chairman / Secretary)

1. Open **Expenses**.
2. Enter the date, category, **paid to**, amount and mode.
3. Enter the matching number: UTR, UPI number, cheque number, or **cash memo number** for cash ([src/app.js:357-371](../Backend/src/app.js#L357)).
4. For cash, the Secretary files the original paper cash memo ([public/app.js:532](../Frontend/app.js#L532)).

### SOP-08 — Defaulter reminders (Chairman / Secretary)

**Defaulters & Reminders** has two options:
- **Send reminder:** a one-to-one reminder to one defaulter ([src/app.js:429-435](../Backend/src/app.js#L429)).
- **Send group reminder:** goes to all active residents ([src/app.js:420-427](../Backend/src/app.js#L420)).

The message can be edited before sending. Default wording comes from Site Settings ([src/db.js:119-122](../Backend/src/db.js#L119)).

### SOP-09 — Publish financial health (Chairman / Secretary)

1. On **Financial Health**, choose From/To (at most 36 months, [src/app.js:31](../Backend/src/app.js#L31)) and click **Show**.
2. Click **Publish to members…**, then enter a title and optional notes.
3. All residents get a notice and see the report under **Financial Reports** ([src/app.js:386-401](../Backend/src/app.js#L386)).

The published figures do not change afterwards.

### SOP-10 — Manage users (Admin)

**Users** page ([src/app.js:187-216](../Backend/src/app.js#L187)):
- **Add a user:** set username, name, role, flat, payment option and password.
- **Someone leaves:** untick **Active**; their login ends at once ([src/app.js:213](../Backend/src/app.js#L213)).
- **Forgotten password:** use **Forgot password?** on the login page and enter the code sent to the account's registered email. This requires configured SMTP. If the user has no working email, reset the password here.
- **New Chairman or Secretary:** change the role. They keep their flat.

### SOP-11 — Set up email notifications (Admin)

Following [README.md](../README.md) (Gmail section):
1. Create an App Password in the society's Gmail account.
2. In **Site Settings**, enter server `smtp.gmail.com`, port 465, SSL, username and sender (the full Gmail sending address), and a current Google App Password (not the regular Gmail password; enter it without spaces). These SMTP credentials belong to the sending mailbox and are separate from recipient email addresses. Save.
3. Use **Send test email** ([src/app.js:227-238](../Backend/src/app.js#L227)).
4. Make sure the Secretary's email address is filled in on **Users** ([src/app.js:495-500](../Backend/src/app.js#L495)).

### SOP-12 — Set up the society bank account (Admin)

In **Site Settings**, enter account name, account number (6-20 digits), IFSC (format ABCD0123456) and bank/branch ([src/app.js:255-260](../Backend/src/app.js#L255)). Until account name, number and IFSC are filled, members cannot pay online ([src/app.js:466](../Backend/src/app.js#L466)).

### SOP-13 — Run tests and produce the test report

`npm run test:report` runs both test suites and rewrites `Test_result_and_Summary\` ([scripts/test-report.js](../Backend/scripts/test-report.js)). It does not touch `Backend\data\society.db`.

### SOP-14 — Back up and restore

- **Restore:** use [§6.4 R1](#64-recovery-procedures-the-current-code-supports).
- **Backup:** **NOT FOUND** — no backup procedure exists in the project. See [§6.5](#65-recommendations-not-implemented--need-your-decision).

### SOP-15 — Troubleshooting

| Symptom | Cause | Action | Reference |
|---|---|---|---|
| Console: "Database not found … Run npm run seed" | `Backend\data\society.db` missing | Restore from a copy (§6.4 R1). Use `npm run seed` only on a test computer. | [server.js:11-14](../Backend/server.js#L11) |
| Error "EADDRINUSE" at start | Port 3000 already used (for example, the app is already running) | Close the other copy, or set `PORT`. **NOT FOUND:** a friendly message for this. | [server.js:17](../Backend/server.js#L17) |
| "Please log in again" | Session older than 8 hours, or password reset | Log in | [src/auth.js:4](../Backend/src/auth.js#L4) |
| Verification list shows "Email not set up" | Email settings empty | SOP-11 | [src/app.js:493](../Backend/src/app.js#L493) |
| "Email failed: …535…" | Wrong email password | Correct the password in Site Settings | [src/app.js:517](../Backend/src/app.js#L517) |
| Members see no **Pay** button | Bank account not set | SOP-12 | [src/app.js:466](../Backend/src/app.js#L466) |
| "You cannot verify your own payment" | Committee member's own transfer | The other committee member verifies it | [src/app.js:556](../Backend/src/app.js#L556) |
| "UTR number is required" / "Cheque number must be 6 digits" | Proof number missing or wrong | Enter the correct number | [src/app.js:346-353](../Backend/src/app.js#L346) |
| Automatic reminders did not go out on the 5th | App was not running | They go out when the app next runs that month | [src/scheduler.js:6-7](../Backend/src/scheduler.js#L6) |

---

## 8. Summary of Gaps (NOT FOUND)

Everything marked NOT FOUND in this document, in one place:

| # | Area | Not found | Section |
|---|---|---|---|
| 1 | Hosting | Custom domain; backups of the hosted disk (Render set-up in [render.yaml](../render.yaml)) | 1.4, 2.6 |
| 2 | Data correction | Edit/delete of payments, bills, expenses | 1.4, 5.8 |
| 3 | Payments | Real payment gateway | 1.4 |
| 4 | Messaging | SMS / WhatsApp | 1.4 |
| 5 | Scope | Multi-society support; SLA / performance targets | 1.4 |
| 6 | Security | Login attempt limit; whole-database encryption; audit log | 2.6 |
| 7 | Lists | Paging beyond fixed row limits | 2.7 |
| 8 | Tooling | Version control; linter; CI; service/container definition; log files | 3.5 |
| 9 | Data | Archiving / retention; privacy policy | 5.8 |
| 10 | Disaster recovery | Backups; off-site copies; RPO/RTO; standby; auto-restart; monitoring; DR tests; protection of `npm run seed` | 6.2 |
| 11 | Operations | Clean (empty) production set-up; graceful shutdown; automatic bill generation; resend email; friendly "port in use" message | SOP-01, 02, 04, D5, SOP-15 |

---

## Appendix A — Files reviewed

| File | Lines | Purpose |
|---|---:|---|
| [package.json](../Backend/package.json) | 17 | Name, version, Node requirement, commands |
| [README.md](../README.md) | 78 | Run instructions, logins, features |
| [PLAN.md](../PLAN.md) | 54 | Original plan and requirement mapping |
| [server.js](../Backend/server.js) | 20 | Entry point |
| [src/app.js](../Backend/src/app.js) | 668 | HTTP server and API |
| [src/db.js](../Backend/src/db.js) | 190 | Schema, settings, migrations |
| [src/auth.js](../Backend/src/auth.js) | 45 | Passwords and sessions |
| [src/finance.js](../Backend/src/finance.js) | 182 | Finance calculations |
| [src/scheduler.js](../Backend/src/scheduler.js) | 95 | Automatic reminders |
| [src/receipt.js](../Backend/src/receipt.js) | 105 | PDF receipts |
| [src/mailer.js](../Backend/src/mailer.js) | 154 | SMTP client |
| [src/util.js](../Backend/src/util.js) | 83 | Helpers |
| [src/seed.js](../Backend/src/seed.js) | 154 | Sample data |
| [scripts/seed.js](../Backend/scripts/seed.js) | 20 | Reset to sample data |
| [scripts/ui-check.js](../Backend/scripts/ui-check.js) | 339 | Browser checks |
| [scripts/test-report.js](../Backend/scripts/test-report.js) | 198 | Test report generator |
| [scripts/json-reporter.js](../Backend/scripts/json-reporter.js) | 26 | Test result reporter |
| [public/index.html](../Frontend/index.html) | 14 | Web page shell |
| [public/app.js](../Frontend/app.js) | 873 | Web page logic |
| [public/styles.css](../Frontend/styles.css) | 151 | Styles |
| [test/app.test.js](../Backend/test/app.test.js), [test/features.test.js](../Backend/test/features.test.js), [test/payments.test.js](../Backend/test/payments.test.js) | 1,161 | Automated tests |
| [test/support/](../Backend/test/support) | 43 | Test helpers |
| [Test_result_and_Summary/](../Test_result_and_Summary) | — | Latest test report |
| `Backend/data/society.db` | binary | Live database (inspected read-only) |

## Appendix B — Glossary

| Term | Meaning |
|---|---|
| Bill / due | One month's maintenance charge for one flat |
| Defaulter | Resident with a bill pending after its due date |
| Resident | Member, Chairman or Secretary (anyone with a flat) |
| UTR | Unique Transaction Reference of a bank transfer (NEFT/IMPS/RTGS) |
| Cash memo | Paper receipt received when paying cash |
| Paise | 1/100 of a rupee; how money is stored |
| SQLite | Database stored in a single file |
| SMTP | Protocol used to send email |
| RPO / RTO | Recovery Point Objective (max data loss) / Recovery Time Objective (max downtime) |
