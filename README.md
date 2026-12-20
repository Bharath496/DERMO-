# Ramkumar Dermo Clinic

A patient-first dermatology clinic website with an appointment booking flow, private appointment lookup, staff dashboard, and downloadable appointment confirmation PDFs.

## What is included

- Responsive public clinic website with consultation information, hours, contact details and directions.
- Four-step booking flow: consultation reason → date/time → patient details → review.
- Availability checks, clinic holidays and blocked slots.
- Private patient lookup using both booking reference and one-time access code.
- Staff dashboard for appointment review, status changes, schedule, holidays, blocked slots and clinic settings.
- Downloadable A4 appointment PDF and browser print view.
- PostgreSQL persistence, encrypted patient fields, CSRF protection, secure sessions, rate limiting and audit events.
- Booking remains disabled until the clinic explicitly verifies its premises, clinician profile, privacy notice and retention policy.

## Run locally on Windows 11 + VS Code

**Recommended local setup:** Node.js 22 or newer, VS Code, and Docker Desktop. Docker runs PostgreSQL locally; the app itself runs with Node.js. No paid API, font, image service or hosting account is required for local development.

### 1. Download and open the project

Download the ZIP for the branch you want to run, extract it, then open the extracted `DERMO-` folder in VS Code.

### 2. Install dependencies

Open **Terminal → New Terminal** in VS Code and run:

```powershell
npm install
```

### 3. Generate local secrets and environment settings

Run once:

```powershell
npm run setup:local
```

This creates a private `.env` file with random session, encryption and cron secrets, plus a local PostgreSQL connection. It will not overwrite an existing `.env`. Keep this file private and never upload it to GitHub.

### 4. Start the local database

Install and open Docker Desktop, then run:

```powershell
docker compose up -d db
```

Wait until the database reports healthy:

```powershell
docker compose ps
```

The database is stored in a named Docker volume and survives normal container restarts.

### 5. Create your staff login

Choose an email address you control and run:

```powershell
npm run admin:create -- admin@local.test
```

Replace the sample email with your preferred staff login. The terminal asks you to enter a unique password (12–200 characters); it is not echoed or saved in plain text.

### 6. Start the website

```powershell
npm run dev
```

Open these pages in your browser:

- Public website: http://localhost:3000/
- Patient appointment lookup: http://localhost:3000/manage
- Staff dashboard: http://localhost:3000/admin
- Health check: http://localhost:3000/api/health

Keep the VS Code terminal running while using the site. Press **Ctrl+C** to stop the app.

### 7. Test the complete appointment journey

1. Open the public website and review the sections, mobile layout, contact details and listed hours.
2. Booking will initially show as unavailable. This is intentional: the clinic must complete its real verification and privacy setup first.
3. Sign in at `/admin` with the staff account you created.
4. In Clinic settings, enter only clinic-approved details and complete the verification/approval checkboxes.
5. Save the settings. Booking becomes available only when all required items are valid.
6. Open the public website again, choose a consultation, date and available slot, enter test patient details, review, and submit.
7. Save the booking reference and private access code shown after submission. The private code is not printed in the PDF.
8. Open `/manage`, enter both values, retrieve the appointment and test the PDF download/print.
9. Return to `/admin` to review the booking and test confirmation, cancellation, holiday and blocked-slot controls.

**Use synthetic test patient details during local testing.** Do not enter real patient information until the clinic has approved the privacy notice, retention schedule, access controls, backup process and hosting arrangements.

## Local database controls

- Start database: `docker compose up -d db`
- Stop database without deleting data: `docker compose stop db`
- Start it again: `docker compose start db`
- View database status: `docker compose ps`
- Stop and delete the local database volume (permanently deletes local test records): `docker compose down -v`

Do not run `docker compose down -v` unless you intentionally want to erase the local database.

## Optional: use a hosted PostgreSQL database

If you do not want Docker, you can use a PostgreSQL provider instead. Copy `.env.example` to `.env` and set the provider's connection string and all required secrets. Check the provider's current commercial-use terms, region, backup and data-processing terms before using it for a real clinic. The local Docker configuration is intended for development and testing, not public production hosting.

## Important before real-world launch

This repository is application code, not a legal/compliance certification or a substitute for clinic approval. Before accepting real patients:

- Verify the clinic's exact address, map pin, phone number, operating hours and contact process.
- Verify the clinician's full name, qualifications and registration details.
- Have the clinic approve the privacy notice, consent language and retention period with appropriate advice.
- Configure and test backups and a restore procedure; do not assume a free database plan provides adequate backups.
- Review applicable Indian data-protection and healthcare obligations, including the DPDP framework.
- Test authentication, booking, lookup, PDF generation, persistence, retention cleanup and recovery in the intended production environment.
- Configure HTTPS, production secrets, monitoring and an approved commercial hosting plan.
- SMS, email and WhatsApp notifications are not implemented. The interface must not imply that a notification was sent.

The default clinic configuration intentionally keeps online booking disabled until the required staff approvals are complete. Do not bypass these checks by inserting made-up details.

## Architecture

- Node.js 22+, Express 5
- PostgreSQL via `pg` and `connect-pg-simple`
- PDFKit appointment documents
- Static HTML, CSS and browser JavaScript (no frontend build step)
- Vercel configuration is retained for deployments that meet the provider's current terms; do not assume a personal/free plan is suitable for commercial clinic operation.

## Tests

```powershell
npm test
```

The automated suite checks repository contracts and key safety/UI requirements. A passing test suite is not a full browser-based, penetration, legal or production acceptance test.
