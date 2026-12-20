"use strict";

const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { Pool } = require("pg");

const root = path.resolve(__dirname, "..");
const port = Number(process.env.SMOKE_PORT || 3187);
const base = "http://127.0.0.1:" + port;
const env = {
  ...process.env,
  NODE_ENV: "test",
  HOST: "127.0.0.1",
  PORT: String(port),
  SESSION_SECRET: process.env.SESSION_SECRET || crypto.randomBytes(48).toString("base64url"),
  DATA_ENCRYPTION_KEY: process.env.DATA_ENCRYPTION_KEY || crypto.randomBytes(32).toString("base64")
};

if (!env.DATABASE_URL) {
  console.error("DATABASE_URL is required for the integration smoke test.");
  process.exit(1);
}

const pool = new Pool({ connectionString: env.DATABASE_URL, max: 3 });
let child;
let childOutput = "";

function cookieFrom(response) {
  const value = response.headers.get("set-cookie");
  assert.ok(value, "Expected the server to issue a session cookie.");
  return value.split(";")[0];
}

async function request(url, options = {}) {
  return fetch(base + url, {
    ...options,
    headers: { ...(options.headers || {}) }
  });
}

async function waitForServer() {
  const deadline = Date.now() + 30000;
  let lastError;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error("Clinic server exited early.\n" + childOutput);
    }
    try {
      const response = await request("/api/health");
      if (response.ok) {
        const health = await response.json();
        assert.equal(health.status, "ok");
        assert.equal(health.database, "connected");
        return;
      }
      lastError = new Error("Health endpoint returned HTTP " + response.status + ".");
    } catch (error) {
      lastError = error;
    }
    await new Promise(resolve => setTimeout(resolve, 250));
  }
  throw new Error("Clinic server did not become healthy: " + (lastError?.message || "timeout") + "\n" + childOutput);
}

function dateInDays(offset) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Kolkata",
      year: "numeric",
      month: "2-digit",
      day: "2-digit"
    }).formatToParts(new Date()).map(part => [part.type, part.value])
  );
  const date = new Date(parts.year + "-" + parts.month + "-" + parts.day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + offset);
  return date.toISOString().slice(0, 10);
}

async function main() {
  child = spawn(process.execPath, ["server.js"], {
    cwd: root,
    env,
    stdio: ["ignore", "pipe", "pipe"]
  });
  child.stdout.on("data", chunk => { childOutput += chunk.toString(); });
  child.stderr.on("data", chunk => { childOutput += chunk.toString(); });

  await waitForServer();

  const initialConfigResponse = await request("/api/config");
  assert.equal(initialConfigResponse.status, 200);
  const initialConfig = await initialConfigResponse.json();
  assert.equal(initialConfig.bookingEnabled, false, "Booking must remain disabled until clinic approvals are complete.");

  const settings = {
    clinic_address: "Automated test clinic address, Coimbatore, Tamil Nadu",
    location_status: "verified",
    location_latitude: "11.0168",
    location_longitude: "76.9558",
    doctor_name: "Integration Test Clinician",
    doctor_experience_years: "5",
    doctor_qualifications: "Test-only verified qualification record for automated integration checks.",
    doctor_verified: "true",
    privacy_notice: "This synthetic privacy notice is used only by automated tests. No real patient data is collected, stored, shared, or processed by this test environment.",
    privacy_notice_approved: "true",
    record_retention_days: "365",
    retention_policy_approved: "true"
  };
  for (const [key, value] of Object.entries(settings)) {
    await pool.query(
      "INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=now()",
      [key, value]
    );
  }

  const configResponse = await request("/api/config");
  assert.equal(configResponse.status, 200);
  const config = await configResponse.json();
  assert.equal(config.bookingEnabled, true, "Booking should enable only after all explicit approvals are present.");

  const csrfResponse = await request("/api/csrf");
  assert.equal(csrfResponse.status, 200);
  const csrfCookie = cookieFrom(csrfResponse);
  const csrf = (await csrfResponse.json()).token;
  assert.ok(csrf);

  let selectedDay;
  let selectedSlot;
  for (let offset = 1; offset <= 7 && !selectedSlot; offset++) {
    const day = dateInDays(offset);
    const response = await request("/api/availability?day=" + encodeURIComponent(day));
    assert.equal(response.status, 200);
    const availability = await response.json();
    selectedSlot = availability.slots.find(slot => slot.available);
    if (selectedSlot) selectedDay = day;
  }
  assert.ok(selectedSlot, "Expected at least one available slot in the next seven days.");

  const bookingResponse = await request("/api/appointments", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: csrfCookie, "x-csrf-token": csrf },
    body: JSON.stringify({
      name: "Synthetic Test Patient",
      phone: "9876543210",
      email: "synthetic.patient@example.test",
      age: 29,
      service: "Acne / acne marks",
      day: selectedDay,
      start: selectedSlot.start,
      reason: "Automated test record only.",
      consent: true,
      terms: true
    })
  });
  if (bookingResponse.status !== 201) {
    throw new Error("Booking failed with HTTP " + bookingResponse.status + ": " + await bookingResponse.text());
  }
  const booking = await bookingResponse.json();
  assert.match(booking.appointment.reference, /^RDC-\d{6}-[A-F0-9]{16}$/);
  assert.equal(booking.appointment.status, "CONFIRMED");
  assert.equal(booking.appointment.name, "Synthetic Test Patient");
  assert.equal(booking.notifications.startsWith("No email"), true);
  assert.match(booking.accessCode, /^[A-Za-z0-9_-]{20,30}$/);

  const lookupResponse = await request("/api/patient/lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: csrfCookie, "x-csrf-token": csrf },
    body: JSON.stringify({
      reference: booking.appointment.reference,
      accessCode: booking.accessCode
    })
  });
  assert.equal(lookupResponse.status, 200);
  const lookup = await lookupResponse.json();
  assert.equal(lookup.appointment.reference, booking.appointment.reference);
  assert.equal(lookup.appointment.phone, "9876543210");

  const pdfResponse = await request("/api/patient/document", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: csrfCookie, "x-csrf-token": csrf },
    body: JSON.stringify({
      reference: booking.appointment.reference,
      accessCode: booking.accessCode
    })
  });
  assert.equal(pdfResponse.status, 200);
  assert.match(pdfResponse.headers.get("content-type") || "", /application\/pdf/);
  const pdf = Buffer.from(await pdfResponse.arrayBuffer());
  assert.equal(pdf.subarray(0, 5).toString("ascii"), "%PDF-");

  const salt = crypto.randomBytes(16);
  const adminPassword = "Integration-Smoke-Password-2026!";
  const adminHash = crypto.scryptSync(adminPassword, salt, 64).toString("hex");
  await pool.query(
    "INSERT INTO admins(email,password_hash) VALUES($1,$2) ON CONFLICT(email) DO UPDATE SET password_hash=excluded.password_hash",
    ["integration-admin@example.test", salt.toString("hex") + ":" + adminHash]
  );

  const loginResponse = await request("/api/admin/login", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: csrfCookie, "x-csrf-token": csrf },
    body: JSON.stringify({ email: "integration-admin@example.test", password: adminPassword })
  });
  if (loginResponse.status !== 200) {
    throw new Error("Admin login failed with HTTP " + loginResponse.status + ": " + await loginResponse.text());
  }
  const login = await loginResponse.json();
  const adminCookie = cookieFrom(loginResponse);
  assert.equal(login.email, "integration-admin@example.test");
  assert.ok(login.csrf);

  const adminListResponse = await request("/api/admin/appointments", {
    headers: { Cookie: adminCookie }
  });
  assert.equal(adminListResponse.status, 200);
  const adminList = await adminListResponse.json();
  assert.ok(adminList.appointments.some(item => item.reference === booking.appointment.reference));

  const cancelResponse = await request("/api/admin/appointments/" + encodeURIComponent(booking.appointment.reference) + "/status", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: adminCookie, "x-csrf-token": login.csrf },
    body: JSON.stringify({ status: "CANCELLED", note: "Automated test cleanup." })
  });
  if (cancelResponse.status !== 200) {
    throw new Error("Staff cancellation failed with HTTP " + cancelResponse.status + ": " + await cancelResponse.text());
  }

  const finalLookupResponse = await request("/api/patient/lookup", {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: csrfCookie, "x-csrf-token": csrf },
    body: JSON.stringify({
      reference: booking.appointment.reference,
      accessCode: booking.accessCode
    })
  });
  assert.equal(finalLookupResponse.status, 200);
  const finalLookup = await finalLookupResponse.json();
  assert.equal(finalLookup.appointment.status, "CANCELLED");

  console.log("Integration smoke test passed: clinic readiness, availability, booking, patient lookup, PDF, staff login/list/cancel, and updated patient status.");
}

main()
  .catch(error => {
    console.error(error);
    if (childOutput) console.error(childOutput);
    process.exitCode = 1;
  })
  .finally(async () => {
    if (child && child.exitCode === null) {
      child.kill("SIGTERM");
      await new Promise(resolve => {
        if (child.exitCode !== null) return resolve();
        child.once("exit", resolve);
        setTimeout(resolve, 5000);
      });
    }
    await pool.end();
  });
