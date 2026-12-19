"use strict";
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const zlib = require("node:zlib");

const dbFile = path.join(
  os.tmpdir(),
  `rdc-test-${process.pid}-${Date.now()}.sqlite`,
);
process.env.DATABASE_FILE = dbFile;
process.env.SESSION_SECRET = "test-session-secret-with-more-than-32-characters";
const { app, db } = require("../server");
let server,
  base,
  cookie = "",
  csrf = "";

function updateCookie(res) {
  const items = res.headers.getSetCookie?.() || [];
  if (items.length) cookie = items.at(-1).split(";")[0];
}
async function call(url, { method = "GET", body, token = true } = {}) {
  const headers = {};
  if (body !== undefined) headers["content-type"] = "application/json";
  if (cookie) headers.cookie = cookie;
  if (method !== "GET" && token) headers["x-csrf-token"] = csrf;
  const res = await fetch(`${base}${url}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  updateCookie(res);
  const type = res.headers.get("content-type") || "";
  const data = type.includes("json")
    ? await res.json()
    : Buffer.from(await res.arrayBuffer());
  return { res, data };
}
function extractPdfText(buffer) {
  const raw = buffer.toString("latin1"), chunks = [];
  let cursor = 0;
  while ((cursor = raw.indexOf("stream\n", cursor)) !== -1) {
    const start = cursor + "stream\n".length;
    const end = raw.indexOf("endstream", start);
    if (end < 0) break;
    try { chunks.push(zlib.inflateSync(buffer.subarray(start, end)).toString("latin1")); } catch {}
    cursor = end + "endstream".length;
  }
  return chunks.join("\n");
}

before(async () => {
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  const salt = crypto.randomBytes(16),
    hash = crypto
      .scryptSync("test-admin-password-123", salt, 64)
      .toString("hex");
  db.prepare("INSERT INTO admins(email,password_hash) VALUES(?,?)").run(
    "admin@test.local",
    `${salt.toString("hex")}:${hash}`,
  );
  const r = await fetch(`${base}/api/csrf`);
  updateCookie(r);
  csrf = (await r.json()).token;
});
after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
  for (const file of [dbFile, `${dbFile}-shm`, `${dbFile}-wal`])
    try {
      fs.rmSync(file, { force: true });
    } catch {}
});

test("public site, schedule, secure booking, race prevention, retrieval, admin workflow and documents", async () => {
  let x = await call("/api/health");
  assert.equal(x.res.status, 200);
  assert.equal(x.data.status, "ok");
  x = await call("/api/config");
  assert.equal(x.data.phone, "6369766926");
  assert.equal(x.data.locationStatus, "verified");
  assert.match(x.data.address, /Avinashi Road/);
  assert.equal(x.data.latitude, 11.008962631225586);
  assert.equal(x.data.feePaise, undefined);
  assert.equal(x.data.bookingEnabled, true);
  assert.ok(x.data.services.includes("Heat rash / skin allergy"));
  for (const route of [
    "/",
    "/admin",
    "/manage",
    "/styles.css",
    "/accessibility.css",
    "/print.css",
    "/app.js",
    "/admin.js",
    "/manage.js",
    "/admin.css",
  ]) {
    x = await call(route);
    assert.equal(x.res.status, 200, `${route} should load`);
  }
  function upcoming(dow) {
    const d = new Date();
    d.setUTCHours(0, 0, 0, 0);
    do {
      d.setUTCDate(d.getUTCDate() + 1);
    } while (d.getUTCDay() !== dow);
    return d.toISOString().slice(0, 10);
  }
  const weekday = upcoming(1),
    weekend = upcoming(0);
  x = await call(`/api/availability?day=${weekday}`);
  assert.equal(x.data.slots.length, 13);
  assert.equal(x.data.slots[0].start, "09:00");
  assert.equal(x.data.slots.at(-1).end, "22:00");
  x = await call(`/api/availability?day=${weekend}`);
  assert.equal(x.data.slots.length, 5);
  assert.equal(x.data.slots[0].start, "10:00");
  assert.equal(x.data.slots.at(-1).end, "15:00");
  const day = new Date();
  day.setUTCDate(day.getUTCDate() + 2);
  let bookDay = day.toISOString().slice(0, 10);
  let slots = (await call(`/api/availability?day=${bookDay}`)).data.slots;
  let first = slots.find((s) => s.available);
  assert.ok(first, "a future slot should be available");
  const payload = {
    name: "Test Patient",
    phone: "9876543210",
    email: "patient@example.test",
    age: 30,
    service: "Heat rash / skin allergy",
    day: bookDay,
    start: first.start,
    reason: "Test request",
    consent: true,
    terms: true,
  };
  x = await call("/api/appointments", {
    method: "POST",
    body: payload,
    token: false,
  });
  assert.equal(x.res.status, 403, "missing CSRF must be rejected");
  x = await call("/api/appointments", { method: "POST", body: payload });
  assert.equal(
    x.res.status,
    201,
    "online booking must use the clinic's authorized premises",
  );
  assert.equal(x.data.appointment.service, "Heat rash / skin allergy");
  assert.equal(x.data.appointment.feePaise, undefined);
  assert.equal(x.data.appointment.status, "CONFIRMED");
  assert.match(x.data.appointment.reference, /^RDC-\d{6}-[A-F0-9]{16}$/);
  assert.equal(x.res.headers.get("cache-control"), "no-store");
  const appointment = x.data.appointment,
    accessCode = x.data.accessCode;
  assert.equal(accessCode.length, 22);
  const stored = db
    .prepare(
      "SELECT patient_name,phone,email,age,reason FROM appointments WHERE reference=?",
    )
    .get(appointment.reference);
  for (const value of Object.values(stored))
    assert.match(
      value,
      /^v1:/,
      "patient-identifying fields must be encrypted at rest",
    );
  x = await call("/api/appointments", { method: "POST", body: payload });
  assert.equal(
    x.res.status,
    409,
    "the same capacity-limited slot cannot be booked twice",
  );
  x = await call("/api/patient/lookup", {
    method: "POST",
    body: {
      reference: appointment.reference,
      accessCode: "wrong-code-which-is-long-enough",
    },
  });
  assert.equal(x.res.status, 404);
  x = await call("/api/patient/lookup", {
    method: "POST",
    body: { reference: appointment.reference, accessCode },
  });
  assert.equal(x.res.status, 200);
  assert.equal(x.data.appointment.name, "Test Patient");
  x = await call("/api/patient/document", {
    method: "POST",
    body: { reference: appointment.reference, accessCode },
  });
  assert.equal(x.res.status, 200);
  assert.match(x.res.headers.get("content-type"), /application\/pdf/);
  assert.equal(x.data.subarray(0, 4).toString(), "%PDF");
  const appointmentPdfText = extractPdfText(x.data);
  assert.ok(appointmentPdfText.includes(Buffer.from("CLINIC ADDRESS").toString("hex")));
  assert.ok(appointmentPdfText.includes(Buffer.from("725B").toString("hex")));
  assert.ok(appointmentPdfText.includes(Buffer.from("vinashi Road").toString("hex")));
  assert.ok(!appointmentPdfText.includes(Buffer.from("address is being verified").toString("hex")));
  x = await call("/api/admin/appointments");
  assert.equal(x.res.status, 401, "admin data remains private");
  x = await call("/api/admin/login", {
    method: "POST",
    body: { email: "admin@test.local", password: "test-admin-password-123" },
  });
  assert.equal(x.res.status, 200);
  csrf = x.data.csrf;
  x = await call("/api/admin/appointments");
  assert.equal(x.res.status, 200);
  assert.equal(x.data.appointments.length, 1);
  assert.equal(x.data.stats[0].count, 1);
  x = await call(
    `/api/admin/appointments?q=${encodeURIComponent("Test Patient")}`,
  );
  assert.equal(x.res.status, 200);
  assert.equal(
    x.data.appointments.length,
    1,
    "admin can search the exact patient name through a keyed index",
  );
  x = await call(`/api/admin/appointments/${appointment.reference}/status`, {
    method: "POST",
    body: { status: "CONFIRMED", note: "Approved in test" },
  });
  assert.equal(
    x.res.status,
    409,
    "confirmed online bookings cannot be re-approved",
  );
  x = await call("/api/patient/lookup", {
    method: "POST",
    body: { reference: appointment.reference, accessCode },
  });
  assert.equal(x.data.appointment.status, "CONFIRMED");
  x = await call(`/api/admin/appointments/${appointment.reference}/document`);
  assert.equal(x.res.status, 200);
  assert.equal(x.data.subarray(0, 4).toString(), "%PDF");
  x = await call(`/api/admin/appointments/${appointment.reference}/status`, {
    method: "POST",
    body: { status: "REJECTED" },
  });
  assert.equal(
    x.res.status,
    409,
    "invalid status transitions must be rejected",
  );
  const later = new Date(`${bookDay}T00:00:00Z`);
  later.setUTCDate(later.getUTCDate() + 1);
  bookDay = later.toISOString().slice(0, 10);
  slots = (await call(`/api/availability?day=${bookDay}`)).data.slots;
  const rescheduleSlot = slots.find((s) => s.available);
  assert.ok(rescheduleSlot);
  x = await call(
    `/api/admin/appointments/${appointment.reference}/reschedule`,
    { method: "POST", body: { day: bookDay, start: rescheduleSlot.start } },
  );
  assert.equal(x.res.status, 200);
  assert.equal(x.data.appointment.status, "CONFIRMED");
  assert.equal(x.data.appointment.day, bookDay);
  first = rescheduleSlot;
  x = await call(`/api/admin/appointments/${appointment.reference}`);
  assert.ok(x.data.events.some((e) => e.action === "RESCHEDULED"));
  x = await call("/api/patient/lookup", {
    method: "POST",
    body: { reference: appointment.reference, accessCode },
  });
  assert.equal(x.data.appointment.day, bookDay);
  assert.equal(x.data.appointment.status, "CONFIRMED");
  x = await call(`/api/admin/appointments/${appointment.reference}/status`, {
    method: "POST",
    body: { status: "CONFIRMED" },
  });
  assert.equal(x.res.status, 409, "a confirmed reschedule stays confirmed");
  const currentSettings = (await call("/api/admin/settings")).data.settings;
  assert.equal(currentSettings.consultation_fee_paise, undefined);
  const schedule = JSON.parse(currentSettings.schedule_json);
  x = await call("/api/admin/settings", {
    method: "PUT",
    body: {
      phone: currentSettings.clinic_phone,
      whatsapp: currentSettings.whatsapp_phone,
      retentionDays: 0,
      privacyNotice: currentSettings.privacy_notice,
      duration: 30,
      schedule,
      address: "Test premises, R.S. Puram, Coimbatore",
      locationNote: currentSettings.location_note,
    },
  });
  assert.equal(x.res.status, 200);
  x = await call(`/api/availability?day=${bookDay}`);
  const overlappingStart = `${String(Number(first.start.slice(0, 2))).padStart(2, "0")}:${String(Number(first.start.slice(3)) + 30).padStart(2, "0")}`;
  assert.equal(
    x.data.slots.find((s) => s.start === overlappingStart)?.available,
    false,
    "a shorter slot overlapping an existing appointment must stay unavailable",
  );
  const second = slots.find((s) => s.available && s.start > first.start);
  assert.ok(second, "a second non-overlapping hourly slot should exist");
  const secondPayload = {
    ...payload,
    day: bookDay,
    phone: "9876543211",
    start: second.start,
  };
  const racing = await Promise.all([
    call("/api/appointments", { method: "POST", body: secondPayload }),
    call("/api/appointments", { method: "POST", body: secondPayload }),
  ]);
  assert.deepEqual(
    racing.map((r) => r.res.status).sort(),
    [201, 409],
    "concurrent submissions must reserve only one copy of a slot",
  );
  const secondBooking = racing.find((r) => r.res.status === 201).data;
  let currentSlots = (await call(`/api/availability?day=${bookDay}`)).data
    .slots;
  const free = currentSlots.find((s) => s.available);
  assert.ok(free);
  x = await call("/api/admin/blocked-slots", {
    method: "POST",
    body: { day: bookDay, start: first.start, reason: "overlap test" },
  });
  assert.equal(x.res.status, 409, "blocked slots cannot overlap appointments");
  x = await call("/api/admin/blocked-slots", {
    method: "POST",
    body: { day: bookDay, start: free.start, reason: "staff meeting" },
  });
  assert.equal(x.res.status, 200);
  x = await call(`/api/availability?day=${bookDay}`);
  assert.equal(
    x.data.slots.find((s) => s.start === free.start).available,
    false,
  );
  x = await call("/api/admin/blocked-slots", {
    method: "DELETE",
    body: { day: bookDay, start: free.start },
  });
  assert.equal(x.res.status, 200);
  x = await call(`/api/admin/appointments/${appointment.reference}/status`, {
    method: "POST",
    body: { status: "CANCELLED", note: "Cancelled in test" },
  });
  assert.equal(x.res.status, 200);
  x = await call(`/api/availability?day=${bookDay}`);
  assert.equal(
    x.data.slots.find((s) => s.start === first.start).available,
    true,
    "cancellation releases capacity",
  );
  x = await call(
    `/api/admin/appointments/${secondBooking.appointment.reference}/status`,
    { method: "POST", body: { status: "CANCELLED" } },
  );
  assert.equal(x.res.status, 200);
  x = await call("/api/admin/holidays", {
    method: "POST",
    body: { day: bookDay, label: "Test holiday" },
  });
  assert.equal(x.res.status, 200);
  x = await call(`/api/availability?day=${bookDay}`);
  assert.equal(x.data.slots.length, 0);
  assert.equal(x.data.holiday, "Test holiday");
  x = await call(`/api/admin/holidays/${bookDay}`, { method: "DELETE" });
  assert.equal(x.res.status, 200);
});
