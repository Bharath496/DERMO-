# Ramkumar Dermo Clinic

Patient-facing clinic website and appointment booking system for Ramkumar Dermo Clinic, at its authorised Avinashi Road premises in Coimbatore.

## Current implementation

- Responsive clinic website with clinic, doctor, service, hours, contact, service-area and privacy sections. The hero uses a clearly labelled illustrative consultation photo (Gustavo Fring via Pexels; Pexels Free to Use license), not a photo of this clinic or Dr. Ramkumar.
- Multi-step booking: select a skin concern, date and live slot, enter patient details, review and confirm.
- Persistent SQLite database with a partial unique index and immediate transactions to prevent duplicate and overlapping bookings.
- Default schedule from the clinic brief: Mondayâ€“Friday, 9:00 AMâ€“10:00 PM; Saturdayâ€“Sunday, 10:00 AMâ€“3:00 PM (India Standard Time). The initial appointment duration is 60 minutes and can be changed by staff.
- Every successful online booking is immediately `CONFIRMED` and reserves its slot. Staff can manage or reschedule it; patients call only for enquiries or changes.
- Online booking is open. The clinic has supplied and authorised the Avinashi Road premises address and map coordinates. Doctor credentials and clinic policy details still need completion.
- The consultation is one appointment type with selectable reasons for visit, including heat rash / skin allergy, rash / itching, acne, eczema / dermatitis, psoriasis, pigmentation, hair / scalp, skin infection, nail, cosmetic skin and other concerns. Staff can edit this list. These are patient-reported topics, not diagnoses or claims that a treatment is offered. Fee details are not shown on the public site, admin list, lookup page or appointment documents.
- Secure appointment lookup with a reference plus a random private access code. The access code is displayed once after submission and is not stored in readable form.
- Appointment PDF showing the current status. Patient downloads require the reference and access code; admin downloads require an authenticated admin session.
- Clinic admin sign-in, appointment search and filters, status actions, rescheduling, audit history, clinic settings, weekly schedule, holidays, blocked slots and appointment counts.
- Email and WhatsApp notifications are explicitly not configured. Patients and staff are told to contact one another directly.
- Google Maps directions and the map embed use the clinic-authorised coordinates at 725B, First Floor, SR Complex, above South Indian Bank, Avinashi Road, Coimbatore - 641018. The third-party map listing supplied to confirm this location is not used as the clinic's name or branding.

## Clinic details used

The site uses the name Ramkumar Dermo Clinic, Dr. Ramkumar, the stated 15 years of experience, the supplied phone and WhatsApp number (6369766926), and the schedule above. The clinic representative authorised the Avinashi Road premises and pin. Fee details are not published. The site does not invent qualifications, registration numbers, facilities, treatments or notification delivery. Qualifications and registration details are explicitly marked as awaiting verification. Service descriptions invite consultation and do not promise a particular procedure.

Before public production use, the clinic still needs to verify the doctor's full professional name, qualifications and registration details; legal clinic identity; facilities and confirmed services; and its privacy identity, data retention period and patient contact process. Do not advertise unverified details as facts.

When configured, the retention setting triggers daily deletion of expired appointment records and their audit history from the live database. Clinic staff should set this only after approving the retention period and backup deletion process. This policy work does not block online booking.

## Booking-flow research

The patient flow follows common booking patterns: choose a reason for visit, review real availability, enter minimum details and confirm the booking. The concern list covers common skin, hair and nail topics; it does not imply diagnosis or treatment availability. Research included [Practo's real-time appointment flow](https://help.practo.com/practo-search/what-is-practo-instant/), [Apollo medical dermatology guidance](https://www.apollohospitals.com/delhi/departments/dermatology/medical-dermatology) and [Continental Hospitals' dermatology consult page](https://continentalhospitals.com/online-doctor-consultation/dermatology/). The appointment PDF uses a hospital-letter hierarchy for clinic identity and address, patient and booking references, appointment status, date, time, and visit instructions, informed by [King's College Hospital's appointment confirmation letter](https://pruh.kch.nhs.uk/wp-content/uploads/PRUH-New-Appointment-Confirmation-v7.1-PAS.pdf) and the [NHS appointment-letter style guide](https://northeastnorthcumbria.nhs.uk/media/qi3b4uca/letters-style-guide-and-phrase-bank_202504.pdf). The interface and text are original.

## Requirements

- Node.js 22.13 or later (tested with Node 24).
- A persistent writable disk for SQLite. Do not use an ephemeral serverless filesystem.
- HTTPS reverse proxy for production.

This first deployment is a single application instance using SQLite. SQLite is appropriate for a small clinic launch and supports atomic slot reservation here. Keep the database on persistent, access-controlled, encrypted storage and run one application instance per database file. Before running multiple instances or adding more clinic locations, migrate the repository's persistence layer to PostgreSQL and use a shared session store.

## Vercel deployment note

Vercel can run the Express application, but its Node.js Functions only have read-only application files and temporary `/tmp` storage. This project currently depends on a persistent SQLite file and SQLite-backed sessions, so a standard Vercel deployment would lose or split booking data between function instances. Vercel itself recommends a hosted database for persistent state. Do not deploy this booking backend to Vercel until the persistence layer and sessions are migrated to shared managed services (for example, PostgreSQL plus a shared session store), schema migrations are adapted, and the booking and concurrency checks pass against that production database. The current tested production shape is a single Node.js application with persistent storage; the included Docker setup can be used on a host that provides a persistent volume.

## Local setup

```powershell
npm install
Copy-Item .env.example .env
npm run dev
```

Open `http://127.0.0.1:3000`. Local development creates random session and encryption keys in `.data/dev-secrets.json` so local restarts can still read the local database. Both files are git-ignored. This file is for local development only: set independent production secrets through a secrets manager and never accept real patient information on an unreviewed local or preview deployment.

The default database is `.data/clinic.sqlite`, created on first start. Set `DATABASE_FILE` in `.env` to use a different path; on Weeny Cloud, the app instead defaults to `$WEENY_DATA_DIR/clinic.sqlite` so data survives code releases and server restarts. Database schema changes are applied from `migrations/` and tracked in `schema_migrations`.

## Admin account setup

Create the first admin in an interactive terminal. The password prompt does not echo the password:

```powershell
npm run admin:create -- clinic-admin@example.com
```

Create additional authorised staff accounts by repeating the command with another email. To reset a password for an existing administrator, run `npm run admin:create -- clinic-admin@example.com --reset`. Passwords must have at least 12 characters. Open `/admin` to sign in. There is no seeded or default admin account.

Staff can maintain opening hours, slot duration, available weekdays, holidays, contact details and selectable consultation reasons in **Clinic settings** while patients book online. Existing active appointments prevent schedule changes that would place them outside the new hours. The booking form does not display fees.

## Environment variables

Copy `.env.example` and set production secrets outside source control:

| Variable                | Purpose                                                                                                                                                                           |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`              | Set to `production` in production.                                                                                                                                                |
| `PORT`                  | HTTP port, default `3000`.                                                                                                                                                        |
| `HOST`                  | Bind address, default `127.0.0.1`; use `0.0.0.0` in a container behind HTTPS.                                                                                                     |
| `DATABASE_FILE`         | SQLite file path; mount a persistent volume at its parent directory.                                                                                                              |
| `WEENY_DATA_DIR`       | Supplied by Weeny Cloud. The app uses this persistent directory if `DATABASE_FILE` is not explicitly set.                                                                         |
| `SESSION_SECRET`        | At least 32 random characters used to sign admin session cookies. Required in production.                                                                                         |
| `DATA_ENCRYPTION_KEY`   | Base64 encoding of exactly 32 random bytes. Required in production; encrypts patient name, phone, email, age, optional reason and admin notes.                                    |
| `BACKUP_ENCRYPTION_KEY` | Independent base64 encoding of exactly 32 random bytes. Required in production; encrypts every backup with AES-256-GCM. Store separately from both the database and backup files. |
| `TRUST_PROXY`           | Set to `1` only when the service sits behind one trusted reverse proxy.                                                                                                           |

Generate independent secrets with Node.js:

```powershell
node -e "console.log(require('node:crypto').randomBytes(48).toString('base64url'))"
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Use the three outputs for `SESSION_SECRET`, `DATA_ENCRYPTION_KEY` and `BACKUP_ENCRYPTION_KEY`, in that order. Keep both encryption keys in a secrets manager, separate from the database and backups. Losing or changing the data key without re-encrypting the database makes encrypted patient fields unrecoverable; losing the backup key makes encrypted backups unrecoverable. Local development keys are randomly generated but are not a substitute for production secret management.

## Production deployment

### Free persistent hosting with Weeny Cloud

Weeny's free server provides persistent disk storage for SQLite, a stable HTTPS app URL, and no card requirement. The free server sleeps after 30 minutes idle, and the first visitor may see a wake-up delay. App data stays on persistent storage at `WEENY_DATA_DIR`; keep backups because provider snapshots are periodic and do not guarantee zero data loss. Review the provider's current limits before launch.

The repository is configured to place its SQLite database under `WEENY_DATA_DIR` when the host supplies it. From this repository directory, use the Weeny CLI to sign in and create a free server, then push the app with `npm ci` as its build command and `npm start` as its start command. Expose port `3000` to receive a stable `onweeny.com` URL. Set `NODE_ENV=production`, `PORT=3000`, `SESSION_SECRET`, `DATA_ENCRYPTION_KEY`, and `BACKUP_ENCRYPTION_KEY` as encrypted app environment values before public use. Keep the app bound to the loopback interface (the app's default) behind Weeny's HTTPS proxy. Do not upload `.env`, `.data`, or a local database.

Weeny free hosting is suitable for a small launch with persistent appointments, but it is not always-on hosting and does not include a production SLA. Configure encrypted backups, clinic-approved retention and privacy settings, and a recovery procedure before accepting real patient information. The first live release also needs an administrator account; create it in an interactive server shell with `npm run admin:create -- <admin-email>`.

### Free Git-connected deployment with Altare

The app can run on Altare's Always Free GitHub app hosting: Git pushes can deploy automatically, the app receives an HTTPS `go.altare.global` address, and Altare documents SQLite use for a single-server app. The free plan has limited shared resources and no uptime SLA; do not enable paid upgrades, bolt purchases, or auto top-up for this project. Review the provider's current [free plan](https://altare.gg/en/pricing) and [App Hosting guide](https://docs.altare.gg/apps).

Create an app from `Bharath496/DERMO-` in the Altare console, connect the GitHub repository, select Node.js 24 (or 22), use `npm ci` for install and `npm start` for start, and set `/api/health` as the health check. The app binds to `0.0.0.0` automatically when Altare sets `ALTARE=1`. Keep a single app instance and leave its database at the default `.data/clinic.sqlite` so the SQLite database and session store use the app's persistent storage. Keep snapshots and encrypted off-host backups; verify a restore before using real patient data.

Set encrypted app variables before accepting bookings: `NODE_ENV=production`, `TRUST_PROXY=1`, a unique `SESSION_SECRET`, and independent `DATA_ENCRYPTION_KEY` and `BACKUP_ENCRYPTION_KEY` values. `TRUST_PROXY=1` is needed for secure cookies behind Altare's HTTPS proxy. Generate the keys locally with the command below; do not commit or send the output to GitHub:

```powershell
node -e "const c=require('node:crypto'); console.log(c.randomBytes(48).toString('base64')); console.log(c.randomBytes(32).toString('base64')); console.log(c.randomBytes(32).toString('base64'))"
```

For the first administrator, temporarily add `ADMIN_INITIAL_PASSWORD` as an encrypted app variable, then add and manually run a one-time command job with `npm run admin:create -- <admin-email>`. The password must be at least 12 characters. Remove `ADMIN_INITIAL_PASSWORD` immediately after the job succeeds, then sign in at `/admin`. Never put the password in the command itself, Git, or logs. Set the clinic-approved privacy notice and retention policy in the admin dashboard before accepting patient details.

Then open `/admin`, set a clinic-approved privacy notice and retention policy, verify the public contact/location details, and configure encrypted off-host backups.

### Vercel

The current Vercel serverless filesystem cannot persist the SQLite file or share SQLite-backed sessions across function instances. This project intentionally does not include a Vercel configuration that would make the booking interface appear live while risking appointment loss. A Vercel deployment requires migrating the persistence and session layers to managed shared storage (for example, Neon PostgreSQL and a shared session store), then running the booking conflict and recovery checks against that database before production traffic is enabled.

1. Build and run the included Docker image, or install dependencies with `npm ci --omit=dev` on a supported Node host.
2. Mount persistent, encrypted storage at `/data` when using the Docker image. The container uses the non-root Node user and listens on port `3000`.
3. Provide `NODE_ENV=production`, a unique session secret, independent 32-byte data and backup encryption keys, and a persistent database path through the hosting platform's secret manager.
4. Put the service behind an HTTPS reverse proxy. Set `TRUST_PROXY=1` only for a trusted proxy. The admin session cookie is `HttpOnly`, `SameSite=Strict`, and secure in production.
5. Create an admin using `docker exec -it <container> npm run admin:create -- clinic-admin@example.com` (or the equivalent command on the host).
6. Configure and verify clinic details in the admin dashboard. Do not use a temporary map result as the clinic's address.
7. Configure encrypted backups, retention and a restore drill before real patient data is accepted.

The app provides `GET /api/health` for hosting health checks. Logs contain server errors but do not intentionally log request bodies or patient records. Use the host's protected log storage and avoid adding patient data to operational notes.

## Database backup and recovery

Create an online SQLite backup, encrypt it with AES-256-GCM and run an integrity check:

```powershell
npm run db:backup -- D:\protected-backups\ramkumar-clinic.rdcb
```

Backups are authenticated with the independent `BACKUP_ENCRYPTION_KEY`, so dates, services, references and search indexes are encrypted too. Keep the backup key separately in a secrets manager. To restore, stop the application, preserve the current database, choose a new target path and run:

```powershell
npm run db:restore -- D:\protected-backups\ramkumar-clinic.rdcb D:\clinic-restore\clinic.sqlite
```

The restore command authenticates and decrypts the backup, checks SQLite integrity and schema, and refuses to overwrite an existing database. After it completes, verify ownership and permissions, point `DATABASE_FILE` at the restored file, restart and check `/api/health`. Rehearse restore and apply the clinic's approved deletion and backup-retention policy; deleting a record from the live database does not erase an older backup.

Admins can permanently delete a patient record from the dashboard. This also removes that appointment's audit history from the live database. Define a clinic-approved retention period and backup deletion process before launch; this repository does not assume a legal retention duration or claim regulatory compliance.

## Security implemented

- Server-side validation, parameterised SQL, limited JSON request bodies and rate limits on booking, lookup and login routes.
- Password hashing with Node's scrypt, session rotation at login, persistent server-side sessions, CSRF tokens on state-changing routes, and admin authorization checks.
- AES-256-GCM encryption for identifying patient fields and admin notes. Search uses keyed hashes for exact patient name or phone searches; appointment reference and date filters are also available.
- Slot conflict checks inside an immediate database transaction, plus a database uniqueness constraint for active slots.
- Patient document lookup requires both a reference and a 128-bit random access code. Identifiers are not put in URL query strings.
- Security headers, restrictive content security policy, no-store API responses, and no third-party JavaScript.

This is security engineering documentation, not a regulatory compliance claim. Have the final deployment and the clinic's privacy notice reviewed for the applicable local requirements before accepting patient data.

## Notifications and location

Email and WhatsApp delivery need provider credentials and clinic-owned sender configuration, neither of which was supplied. No notification is sent and the app does not imply one was. Until integration is configured, staff must contact patients using the supplied phone number.

The authorised location is 725B, First Floor, SR Complex, above South Indian Bank, Avinashi Road, Coimbatore - 641018 (11.008962631225586, 76.97992706298828). The public map and directions use these supplied coordinates. Staff can update the address and coordinate pair in clinic settings. Google Maps loads only after the visitor presses **Load Google Map**.

## Development and tests

```powershell
npm run dev
npx playwright install chromium
$env:BROWSER_CHANNEL = "chromium"
npm test
```

The browser test uses Playwright and its installed Chromium build. Microsoft Edge Stable can be used instead by omitting `BROWSER_CHANNEL`. The automated API, browser and backup-crypto tests use isolated temporary data and verify health/configuration, default weekday and weekend slots, CSRF rejection, patient-field encryption, conflict prevention including concurrent bookings and duration overlap, secure patient lookup, fee-free PDF generation, admin authorization, status transitions, mobile menu and horizontal overflow, automatic booking confirmation, patient retrieval, and encrypted backup tamper detection. Test databases are removed after the run.


