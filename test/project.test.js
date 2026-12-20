"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");

test("PostgreSQL schema contains persistent clinic tables and overlap protection", () => {
  const sql = read("db/schema.sql");
  for (const table of ["admins", "settings", "holidays", "blocked_slots", "appointments", "appointment_events"]) {
    assert.match(sql, new RegExp("CREATE TABLE IF NOT EXISTS " + table));
  }
  assert.match(sql, /appointments_active_slot_idx/);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS "session"/);
  assert.match(sql, /REFERENCES appointments\(reference\) ON DELETE CASCADE/);
});

test("server uses PostgreSQL and encrypts patient fields", () => {
  const server = read("server.js");
  assert.match(server, /new Pool\(/);
  assert.match(server, /aes-256-gcm/);
  assert.match(server, /function dbRateLimit/);
  assert.doesNotMatch(server, /express-rate-limit/);
  assert.match(server, /createHmac\("sha256"/);
  assert.doesNotMatch(server, /better-sqlite3|clinic\.sqlite/);
});

test("booking checks clinic readiness and reserves slots transactionally", () => {
  const server = read("server.js");
  assert.match(server, /bookingEnabled: readiness\.length === 0/);
  assert.match(server, /pg_advisory_xact_lock/);
  assert.match(server, /FROM blocked_slots WHERE day=\$1/);
  assert.ok(server.includes('app.get("/api/maintenance/retention"'));
});

test("booking readiness requires explicit clinic verification and approvals", () => {
  const server = read("server.js");
  assert.match(server, /location_status: "pending"/);
  assert.match(server, /doctor_verified: "false"/);
  assert.match(server, /privacy_notice_approved: "false"/);
  assert.match(server, /retention_policy_approved: "false"/);
  assert.match(server, /const doctorVerified = values\.doctor_verified === "true"/);
  assert.match(server, /if \(!doctorVerified\)/);
  assert.match(server, /const privacyApproved = values\.privacy_notice_approved === "true"/);
  assert.match(server, /if \(!privacyApproved\)/);
  assert.match(server, /const retentionApproved = values\.retention_policy_approved === "true"/);
  assert.match(server, /if \(!retentionApproved\)/);
  assert.match(server, /body\.locationVerified === true/);
  assert.match(server, /locationVerified && \(!latitude \|\| !longitude\)/);
  assert.match(server, /body\.doctorVerified === true/);
  assert.match(server, /body\.privacyNoticeApproved === true/);
  assert.match(server, /body\.retentionPolicyApproved === true/);
});

test("public config hides clinician and clinic details until approved", () => {
  const server = read("server.js");
  assert.match(server, /doctor: doctorVerified \?/);
  assert.match(server, /doctorRole: doctorVerified \?/);
  assert.match(read("public/app.js"), /config\.doctorRole/);
  assert.match(server, /qualifications: doctorVerified \?/);
  assert.match(server, /address: locationVerified \?/);
  assert.match(server, /latitude: locationVerified \?/);
  assert.match(server, /privacyNotice: privacyApproved \?/);
  assert.match(server, /retentionDays: retentionApproved \?/);
});

test("each booking stores the exact privacy notice digest and consent timestamp", () => {
  const server = read("server.js");
  const sql = read("db/schema.sql");
  assert.match(sql, /privacy_notice_hash char\(64\) NOT NULL/);
  assert.match(sql, /privacy_consent_at timestamptz/);
  assert.match(server, /createHash\("sha256"\)\.update\(config\.privacyNotice/);
  assert.match(server, /privacy_notice_hash,privacy_consent_at,status/);
  assert.match(server, /privacyNoticeHash\]$/m);
  assert.match(server, /approved privacy notice SHA-256/);
});

test("unverified clinic location is not printed as a street address", () => {
  const app = read("public/app.js");
  const html = read("public/index.html");
  assert.match(app, /const area = "Coimbatore, Tamil Nadu"/);
  assert.doesNotMatch(html, /11\.008962631225586/);
  assert.doesNotMatch(html, /725B, First Floor, SR Complex/);
});

test("patient-first redesign is loaded across public, lookup and staff pages", () => {
  const home = read("public/index.html");
  const lookup = read("public/manage.html");
  const admin = read("public/admin.html");
  assert.match(home, /refresh\.css/);
  assert.match(home, /href="\/manage"/);
  assert.match(lookup, /refresh\.css/);
  assert.match(admin, /refresh\.css/);
  assert.match(admin, /admin-refresh\.css/);
  const design = read("public/refresh.css");
  assert.match(design, /@media\(max-width:700px\)/);
  assert.match(design, /prefers-reduced-motion:reduce/);
  assert.match(read("public/print.css"), /appointment-paper/);
});

test("appointment confirmation includes patient, visit, arrival and document-status details", () => {
  const server = read("server.js");
  assert.match(server, /function pdfBuffer\(appointment, clinic\)/);
  assert.match(server, /Appointment confirmation/);
  assert.match(server, /Patient details/);
  assert.match(server, /Appointment date/);
  assert.match(server, /Appointment time · IST/);
  assert.match(server, /Street address pending verification/);
  assert.match(server, /field\("Clinician", clinic\.doctor/);
  assert.match(server, /Before you arrive/);
  assert.match(server, /not a medical certificate or prescription/i);
  assert.match(read("public/app.js"), /PRIVATE ACCESS CODE/);
  assert.match(read("public/app.js"), /Street address pending verification/);
});

test("patient website exposes accessible booking, lookup, and emergency guidance", () => {
  const html = read("public/index.html");
  for (const id of ["booking-date", "service-options", "slot-options", "patient-name", "patient-phone", "privacy-consent", "booking-success"]) {
    assert.ok(html.includes('id="' + id + '"'), "missing " + id);
  }
  assert.match(html, /Skip to main content/);
  assert.match(html, /id="wizard-error" class="alert alert-error" role="alert" tabindex="-1"/);
  assert.ok(read("public/app.js").includes("function showError(message, fieldId)"));
  assert.match(read("public/app.js"), /aria-describedby/);
  const app = read("public/app.js");
  assert.ok(app.includes('$$(".wizard-page").forEach'));
  assert.equal(app.split("\n").some((line) => line.trimStart().startsWith('$(".wizard-page")')), false);
  assert.match(html, /medical emergency/i);
  assert.match(read("public/manage.html"), /id="lookup-form"/);
  assert.match(read("public/admin.html"), /id="login-form"/);
});

test("local Windows setup creates secrets without overwriting existing .env", () => {
  const setup = read("scripts/setup-local.js");
  const compose = read("docker-compose.yml");
  const pkg = JSON.parse(read("package.json"));
  assert.match(setup, /existsSync\(envPath\)/);
  assert.match(setup, /flag: "wx"/);
  assert.match(setup, /randomBytes\(32\)/);
  assert.match(compose, /postgres:16-alpine/);
  assert.match(compose, /pg_isready/);
  assert.equal(pkg.scripts["setup:local"], "node scripts/setup-local.js");
});
