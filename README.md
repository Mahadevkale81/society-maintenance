# Society Maintenance Application

A local web application for managing housing society maintenance. It runs only on this computer.

## Requirements

- Node.js 22.13 or newer (no other packages to install)

## Project structure

```text
Frontend/                 web page (index.html, app.js, styles.css), served by the backend
Backend/                  Node.js server, API, database, scripts and tests (has its own package.json)
  server.js, src/, scripts/, test/, data/society.db
Technical_Documentation/  technical document, diagrams, screenshots
Test_result_and_Summary/  test report written by npm run test:report
Not Required/             duplicate files moved out of the project (safe to delete)
package.json              forwards the npm commands below to Backend
```

Run the commands from the project root (or from inside Backend).

## Run

First set the sample-login passwords: copy `Backend\.env.example` to `Backend\.env` and replace each
`change-me` with a password of your choice (6-128 characters). `Backend\.env` stays on your computer
and is never committed.

```powershell
copy Backend\.env.example Backend\.env   # then edit Backend\.env
npm run seed    # creates Backend\data\society.db with sample users and data (deletes existing data)
npm start       # open http://127.0.0.1:3000
npm test        # automated tests (uses a temporary database)
npm run test:ui       # browser checks in headless Edge/Chrome (temporary database)
npm run test:report   # runs both and writes the module-wise report to Test_result_and_Summary\
```

## Sample logins

Passwords are the ones you set in `Backend\.env` (`SEED_ADMIN_PASSWORD`, `SEED_CHAIRMAN_PASSWORD`,
`SEED_SECRETARY_PASSWORD`, `SEED_MEMBER_PASSWORD`).

| Role | Username | Password from `Backend\.env` |
|------|----------|----------|
| Admin | admin | `SEED_ADMIN_PASSWORD` |
| Chairman (flat A-201) | chairman | `SEED_CHAIRMAN_PASSWORD` |
| Secretary (flat B-201) | secretary | `SEED_SECRETARY_PASSWORD` |
| Members | a101, a102, a103, a104, b101, b102, b103, b104, c101, c102 | `SEED_MEMBER_PASSWORD` |

Sample defaulters: A-103 (3 months), C-101 (2 months), B-101 (1 month), B-103 (half of the current month).
Sample 6-monthly payment option: a104, b102, c102 (all other members are monthly).

## What each role can do

- **Admin**: add, edit and deactivate users, reset passwords, assign roles, set each member's payment option (monthly or 6-monthly); edit society name, address, currency, monthly maintenance amount, due day and reminder message templates.
- **Chairman / Secretary**: view financial health for any period, publish it to members, generate monthly bills, record payments, record expenses (who was paid, payment mode, and UTR / cheque no. / cash memo no.), view defaulters, send group and one-to-one reminders, view the reminder log. They are also residents with their own flat: My Maintenance, receipts, Pay and notices, exactly like members. Nobody records or verifies a payment for their own flat; the other committee member does.
- **Member** (read only): own maintenance bills with paid / pending / overdue, PDF receipt for every payment, notices and reminders, published financial health.
- **All users** can change their own password from the top bar after logging in. The current password is required; new passwords must be 6-128 characters. Changing it signs out the user's other sessions.
- **Forgot password** on the login page sends a one-time code to the email address saved on an active account in **Users**. The code expires after 15 minutes and can be tried five times. This requires working SMTP settings in **Site Settings**; use **Send test email** to verify delivery. If no code arrives, check the saved email and spam folder, then ask an Admin to reset the password.

Reminders are delivered inside the application: group reminders appear for every member under
Notices, and one-to-one reminders appear only for that member.

## Automatic reminders

While the app is running it checks every hour:

- **Monthly members**: reminder on the 5th of every month for that month's maintenance.
- **6-monthly members**: reminder on 5 April (for April–September) and 5 October (for October–March).
- Members who have already paid for the whole period are skipped.
- Each reminder is sent once. If the app was not running on the 5th, it is sent the next time the app runs in that month.
- The message wording is set by Admin in Site Settings.

## Paying by net banking

1. Admin enters the society bank account (Site Settings). The sample data uses a made-up account.
2. Member clicks **Pay** on a bill, sees the bank details and amount, and transfers the money from
   their own bank's net banking (NEFT / IMPS).
3. Member enters the amount, transfer date and transaction reference (UTR) and submits.
   The bill shows **Payment verification in progress**.
4. Every active Secretary with an email address on the Users page gets an email.
5. Chairman / Secretary checks the bank statement and, under **Payment Verification**, clicks
   **Confirm** (bill becomes **Paid**, receipt generated) or **Reject** with a reason (member sees
   the reason and can submit again).

While a payment is waiting for verification, that bill is left out of the defaulter list and automatic reminders.

### Setting up email (Gmail)

1. In the Gmail account the society will send from, turn on 2-Step Verification and create an
   App Password (Google Account → Security → App passwords).
2. In Site Settings: server `smtp.gmail.com`, port `465`, security SSL, username and sender = that
   Gmail address, password = the current Google App Password (not your regular Gmail password).
   The SMTP username/password are the sending mailbox credentials, not the recipient's address.
   Enter the App Password without spaces. Save, then use **Send test email**. If Google reports
   `535-5.7.8 Username and Password not accepted`, verify the Gmail username and create a new App
   Password for that same Google account.
3. Make sure the Secretary's email address is filled in on the Users page.

The email password is stored **encrypted** (AES-256-GCM) in the local database file
(`Backend\data\society.db`) and is never shown on screen. The encryption key is
`SETTINGS_ENCRYPTION_KEY` in `Backend\.env`, created automatically the first time you run `npm start`;
it is never committed. Back up `Backend\.env` together with the database: if the key is lost, enter
the email password again in Site Settings. Login passwords are stored as one-way salted hashes.

## Receipts

Every recorded payment gets a receipt number (R-000001, …). Members download their receipts as PDF
from My Maintenance → My Receipts. Chairman and Secretary can also download any receipt from
Dues & Payments → Recent payments. Standard PDF fonts cannot show the ₹ sign, so receipts show "Rs.".
