# Society Maintenance Application – Plan

## Scope (from requirements only)

| # | Requirement | How it is delivered |
|---|-------------|---------------------|
| 1 | Admin manages users and site/web configuration | Admin role: Users page (add / edit / deactivate / reset password / assign role) and Settings page (society name, address, currency, monthly maintenance, due day, reminder message templates) |
| 1 | Chairman & Secretary access society finance and reporting | Finance roles: Dashboard (financial health), Dues & Payments, Expenses, Defaulters & Reminders, Reminder Log |
| 2 | Members have read access to their maintenance and pending amount | Member role: My Maintenance (read only), all dues with paid / pending / overdue status |
| 3 | Society financial health published to members | Chairman/Secretary publish a financial-health snapshot for a chosen period; members see it under "Financial Health" |
| 4 | Defaulter-list reminder to the group | "Send group reminder" posts the defaulter list to the society notice board, which every member sees |
| 5 | One-to-one reminder to a defaulter | "Send reminder" on a defaulter posts a private notice that only that member sees |
| 6 | Sample users and data, tested | Seed script creates sample admin, chairman, secretary, 10 members, 6 months of dues, payments, expenses; automated test suite |
| 7 | Validation before publishing | App runs only on this computer (http://127.0.0.1:3000); nothing is deployed |

## Dependencies

| Dependency | Version | Why |
|------------|---------|-----|
| Node.js | 22.13+ (installed: 25.9.0) | Runtime, web server (`node:http`), database (`node:sqlite`), password hashing (`node:crypto`), tests (`node:test`) |
| npm packages | none | No third-party installs needed |
| Browser | any modern browser | User interface |

## Architecture

```
Backend/server.js            entry point (starts on 127.0.0.1:3000)
Backend/src/db.js            SQLite schema + default settings
Backend/src/auth.js          password hashing (scrypt) + sessions
Backend/src/finance.js       dues / pending / defaulter / financial-health calculations
Backend/src/app.js           JSON API, role checks, static file serving
Backend/src/seed.js          sample data
Backend/scripts/seed.js      resets the database with sample data
Frontend/            web page (HTML, CSS, JavaScript)
Backend/test/app.test.js     automated tests
```

Data: users, sessions, settings, dues (one per member per month), payments, expenses,
financial_reports (published snapshots), reminders.

Security: hashed passwords, HTTP-only same-site session cookie, every API call checks the
user's role on the server, members can only read their own dues.

## Steps

1. Database schema and settings
2. Login, sessions, role checks
3. Admin: users and settings
4. Finance: dues, payments, expenses, financial health, publishing
5. Defaulters and group / one-to-one reminders
6. Member views
7. Web page for every role
8. Sample data, automated tests, manual API walkthrough
9. Hand over for validation
