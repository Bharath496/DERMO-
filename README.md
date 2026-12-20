# Ramkumar Dermo Clinic

Patient-facing dermatology clinic website with appointment booking, secure patient lookup, a staff dashboard, and downloadable appointment PDFs.

## Architecture

- **Web and API:** Express on Vercel Node.js Functions.
- **Database:** Neon PostgreSQL. Appointment records are stored in PostgreSQL, not on the serverless filesystem.
- **Sessions:** PostgreSQL-backed sessions using `connect-pg-simple`.
- **Patient data:** Name, phone, email, age, free-text note, service label, and staff notes are encrypted with AES-256-GCM before storage. Search uses keyed HMAC indexes. Each booking also stores the SHA-256 digest of the exact privacy notice shown at consent time and a consent timestamp.
- **Documents:** PDFKit generates an appointment record after a successful booking or authenticated lookup.

The legacy SQLite/Docker deployment files were removed from this branch. The existing Neon `appointment_requests` table is preserved; the new application creates its own `appointments`, `admins`, `settings`, `holidays`, `blocked_slots`, and audit tables without deleting existing records.

## Local setup

Use Node.js 22.13 or newer.

1. Create a Neon PostgreSQL database and copy its connection string.
2. Copy `.env.example` to `.env`.
3. Set `DATABASE_URL`, `SESSION_SECRET` (at least 32 random characters), and `DATA_ENCRYPTION_KEY` (base64 for exactly 32 random bytes). Set a separate `CRON_SECRET`.
4. Install dependencies with `npm install`.
5. Run `npm start`.
6. Check `http://localhost:3000/api/health`. The first request creates the application schema.
7. Create the first staff login with `npm run admin:create -- staff@example.com`. The password is entered interactively and is stored only as a scrypt hash.

Do not commit `.env` or share secret values.

## Deployment and free-tier constraints

The repository includes Vercel configuration for the existing deployment. **Do not use Vercel Hobby to operate the clinic website as a commercial clinic service:** Vercel's current Hobby terms limit that plan to personal or non-commercial use. Confirm that the deployment is on a plan permitted for the clinic, or migrate to a provider whose current free terms explicitly allow the intended commercial use. Never assume a free tier is suitable for patient records just because it can host the code.

Configure these environment variables in Vercel:

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Neon PostgreSQL connection string |
| `SESSION_SECRET` | Random session-signing secret, 32+ characters |
| `DATA_ENCRYPTION_KEY` | Base64-encoded 32-byte random key |
| `CRON_SECRET` | Separate random secret for the daily retention task |
| `DB_POOL_MAX` | Use `1` for the serverless connection pool |

Set the variables for Production and Preview. Use a separate Neon branch for Preview so test bookings do not enter the production database. The application runs in Vercel's Singapore region to stay close to the Neon database region.

## Routes

- `/` — clinic website and booking flow
- `/manage` — patient appointment lookup
- `/admin` — staff dashboard
- `/api/health` — application and database health
- `/api/config` — public clinic configuration
- `/api/availability?day=YYYY-MM-DD` — live appointment availability

## Booking readiness

Online booking remains disabled until an authorised clinic administrator explicitly confirms all of the following in the staff dashboard:
- verified clinic premises and map details;
- verified clinician qualifications and registration details;
- an approved patient privacy notice (the exact notice digest and consent timestamp are stored with each booking);
- a clinic-approved retention period from 30 to 3,650 days.

Entering text alone does not mark these items as approved. The administrator must tick each relevant confirmation control. These controls record the clinic's attestation; they do not independently verify credentials or premises.

The staff dashboard displays the outstanding setup items. Do not enter invented credentials, legal text, or retention periods. Email and WhatsApp notifications are not implemented; the interface tells patients that no notification was sent.

## Operational notes

- Appointment creation uses a PostgreSQL transaction and a per-day advisory lock to prevent overlapping bookings.
- The server rechecks blocked slots and clinic holidays inside the transaction.
- Patient lookup requires both a reference and a private access code.
- CSRF protection, secure HTTP-only session cookies, rate limits, security headers, and no-store API responses are enabled.
- The patient journey includes persistent field labels, keyboard focus handling, step announcements, field-linked error summaries, visible focus indicators, and reduced-motion support. This is design work toward WCAG 2.2 AA, not a formal accessibility certification.
- The clinic must approve the privacy notice, consent wording, retention schedule, and patient-data handling before accepting real patient information. India's DPDP Act and 2025 Rules are relevant to this processing.
- A daily Vercel Cron endpoint runs the configured retention cleanup. A retention value of `0` disables deletion.
- Free database plans may have usage caps, pause rules, and limited or absent managed backups. Prisma Postgres Free currently has no daily automatic backups and its HIPAA support is not included on the Free plan; review the provider terms, backup policy, data region, and privacy obligations before using it. Keep a separate encrypted backup and test restore before storing real patient information. A free plan is not a substitute for an appropriate clinic data-processing agreement, compliance review, or operational support.

## Tests

`npm test` runs repository-level checks for the PostgreSQL schema, API architecture, and required patient-facing routes. A deployed smoke test must still verify the live health endpoint, a synthetic booking, patient lookup, PDF download, staff sign-in, and persistence after a redeploy. The GitHub Actions source checks are not a production smoke test or a security audit.
