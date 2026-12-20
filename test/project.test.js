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
