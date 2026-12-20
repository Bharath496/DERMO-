"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
require("dotenv").config({ path: path.resolve(__dirname, ".env") });
const express = require("express");
const session = require("express-session");
const PgSession = require("connect-pg-simple")(session);
const { Pool } = require("pg");
const helmet = require("helmet");
const PDFDocument = require("pdfkit");

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");
const SESSION_SECRET = process.env.SESSION_SECRET || "";
if (SESSION_SECRET.length < 32) throw new Error("SESSION_SECRET must contain at least 32 characters.");
const DATA_KEY = Buffer.from(process.env.DATA_ENCRYPTION_KEY || "", "base64");
if (DATA_KEY.length !== 32) throw new Error("DATA_ENCRYPTION_KEY must be base64 for exactly 32 random bytes.");

const ENC_KEY = crypto.createHash("sha256").update("rdc:field-encryption:").update(DATA_KEY).digest();
const INDEX_KEY = crypto.createHash("sha256").update("rdc:search-index:").update(DATA_KEY).digest();
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: Number(process.env.DB_POOL_MAX || 3),
  idleTimeoutMillis: 10000,
  connectionTimeoutMillis: 8000,
  allowExitOnIdle: true
});
const schema = fs.readFileSync(path.join(__dirname, "db", "schema.sql"), "utf8");
const DEFAULT_SERVICES = [
  "Heat rash / skin allergy", "Skin rash / itching", "Acne / acne marks",
  "Eczema / dermatitis", "Psoriasis", "Pigmentation / dark spots",
  "Hair fall / scalp concerns", "Skin infection concern", "Nail concern",
  "Cosmetic skin concern", "Other skin concern"
];
const defaults = {
  clinic_phone: "6369766926",
  whatsapp_phone: "6369766926",
  doctor_name: "Clinic clinician",
  doctor_experience_years: "0",
  doctor_qualifications: "Qualifications and registration details pending verification.",
  doctor_verified: "false",
  privacy_notice_approved: "false",
  retention_policy_approved: "false",
  slot_duration_minutes: "60",
  clinic_address: "725B, First Floor, SR Complex, above South Indian Bank, Avinashi Road, Coimbatore - 641018",
  location_status: "pending",
  location_note: "Premises and map pin must be confirmed by an authorised clinic representative.",
  location_latitude: "11.008962631225586",
  location_longitude: "76.97992706298828",
  privacy_notice: "",
  record_retention_days: "0",
  services_json: JSON.stringify(DEFAULT_SERVICES),
  schedule_json: JSON.stringify({
    0: { open: "10:00", close: "15:00" },
    1: { open: "09:00", close: "22:00" },
    2: { open: "09:00", close: "22:00" },
    3: { open: "09:00", close: "22:00" },
    4: { open: "09:00", close: "22:00" },
    5: { open: "09:00", close: "22:00" },
    6: { open: "10:00", close: "15:00" }
  })
};
const ready = (async () => {
  const client = await pool.connect();
  try {
    await client.query("SELECT pg_advisory_lock(19012026)");
    await client.query(schema);
    for (const [key, value] of Object.entries(defaults)) {
      await client.query(
        "INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO NOTHING",
        [key, value]
      );
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock(19012026)").catch(() => {});
    client.release();
  }
})();

function encryptField(value) {
  const text = String(value ?? "");
  if (!text) return "";
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", ENC_KEY, nonce);
  const encrypted = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return `v1:${nonce.toString("hex")}:${cipher.getAuthTag().toString("hex")}:${encrypted.toString("base64")}`;
}
function decryptField(value) {
  if (value === null || value === undefined || value === "") return "";
  const [version, nonce, tag, payload] = String(value).split(":");
  if (version !== "v1" || !nonce || !tag || !payload) throw new Error("Stored clinic data has an unsupported encryption format.");
  try {
    const decipher = crypto.createDecipheriv("aes-256-gcm", ENC_KEY, Buffer.from(nonce, "hex"));
    decipher.setAuthTag(Buffer.from(tag, "hex"));
    return Buffer.concat([decipher.update(Buffer.from(payload, "base64")), decipher.final()]).toString("utf8");
  } catch {
    throw new Error("Unable to decrypt clinic data. Check DATA_ENCRYPTION_KEY and the matching database backup.");
  }
}
function searchIndex(value) {
  return crypto.createHmac("sha256", INDEX_KEY)
    .update(String(value || "").normalize("NFKC").trim().toLocaleLowerCase("en-IN").replace(/\s+/g, " "))
    .digest("hex");
}
function hashAccess(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}
function sameHash(a, b) {
  const x = Buffer.from(String(a || ""));
  const y = Buffer.from(String(b || ""));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function validDate(value) {
  return typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value + "T00:00:00Z")) &&
    new Date(value + "T00:00:00Z").toISOString().slice(0, 10) === value;
}
function toMinutes(value) {
  const [h, m] = value.split(":").map(Number);
  return h * 60 + m;
}
function hm(value) {
  return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
}
function istClock() {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit",
    day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  }).formatToParts(new Date());
  const value = Object.fromEntries(parts.map(x => [x.type, x.value]));
  return { day: `${value.year}-${value.month}-${value.day}`, minute: Number(value.hour) * 60 + Number(value.minute) };
}
function dateAfter(day, count) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}
async function setting(key) {
  await ready;
  const result = await pool.query("SELECT value FROM settings WHERE key=$1", [key]);
  return result.rows[0]?.value ?? defaults[key] ?? "";
}
async function allSettings() {
  await ready;
  const result = await pool.query("SELECT key,value FROM settings ORDER BY key");
  return Object.fromEntries(result.rows.map(row => [row.key, row.value]));
}
async function serviceList() {
  return JSON.parse(await setting("services_json"));
}
async function publicConfig() {
  const values = await allSettings();
  const retentionDays = Number(values.record_retention_days) || 0;
  const locationVerified = Boolean(String(values.clinic_address || "").trim()) && values.location_status === "verified";
  const doctorVerified = values.doctor_verified === "true" && !/pending verification/i.test(values.doctor_qualifications || "");
  const privacyApproved = values.privacy_notice_approved === "true" && String(values.privacy_notice || "").trim().length >= 100;
  const retentionApproved = values.retention_policy_approved === "true" && retentionDays >= 30 && retentionDays <= 3650;
  const readiness = [];
  if (!locationVerified) readiness.push("Confirm the clinic address and map pin.");
  if (!doctorVerified) readiness.push("Verify the doctor's qualifications and registration details.");
  if (!privacyApproved) readiness.push("Add and explicitly approve the patient privacy notice.");
  if (!retentionApproved) readiness.push("Set and explicitly approve the clinic patient-record retention period (30–3,650 days).");
  return {
    name: "Ramkumar Dermo Clinic",
    specialty: "Dermatology and skin care",
    doctor: doctorVerified ? (values.doctor_name || defaults.doctor_name) : "Clinic clinician",
    doctorRole: doctorVerified ? "Clinic clinician" : "Clinician profile pending verification",
    experience: !doctorVerified
      ? "Experience details pending verification"
      : Number(values.doctor_experience_years) > 0
        ? `${values.doctor_experience_years} years of experience`
        : "Experience not specified",
    qualifications: doctorVerified ? values.doctor_qualifications : defaults.doctor_qualifications,
    phone: values.clinic_phone || defaults.clinic_phone,
    whatsapp: values.whatsapp_phone || defaults.whatsapp_phone,
    address: locationVerified ? values.clinic_address : "",
    locationStatus: locationVerified ? "verified" : "pending",
    locationNote: values.location_note || "",
    latitude: locationVerified ? (Number(values.location_latitude) || null) : null,
    longitude: locationVerified ? (Number(values.location_longitude) || null) : null,
    schedule: JSON.parse(values.schedule_json || defaults.schedule_json),
    duration: Number(values.slot_duration_minutes) || 60,
    services: JSON.parse(values.services_json || defaults.services_json),
    privacyNotice: privacyApproved ? values.privacy_notice : "The clinic has not yet published its approved privacy notice. Online appointment booking is temporarily unavailable.",
    retentionDays: retentionApproved ? retentionDays : 0,
    bookingEnabled: readiness.length === 0,
    bookingReadiness: readiness,
    notificationsConfigured: false
  };
}
async function generateSlots(day, duration, schedule) {
  if (!validDate(day) || duration < 15 || duration > 240) return [];
  const plan = schedule[new Date(day + "T00:00:00Z").getUTCDay()];
  if (!plan || !/^\d\d:\d\d$/.test(plan.open) || !/^\d\d:\d\d$/.test(plan.close)) return [];
  const open = toMinutes(plan.open), close = toMinutes(plan.close);
  if (open >= close) return [];
  const now = istClock(), min = day === now.day ? now.minute : -1;
  const [occupied, blocked] = await Promise.all([
    pool.query("SELECT start_time,end_time FROM appointments WHERE day=$1 AND status IN ('REQUEST_RECEIVED','CONFIRMED')", [day]),
    pool.query("SELECT start_time,end_time FROM blocked_slots WHERE day=$1", [day])
  ]);
  const slots = [];
  for (let start = open; start + duration <= close; start += duration) {
    const from = hm(start), to = hm(start + duration);
    const overlap = occupied.rows.some(x => x.start_time < to && x.end_time > from);
    const blockedOverlap = blocked.rows.some(x => x.start_time < to && x.end_time > from);
    slots.push({ start: from, end: to, available: start > min && !overlap && !blockedOverlap });
  }
  return slots;
}
function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}
function dbRateLimit(scope, limit, windowMs) {
  return asyncHandler(async (req, res, next) => {
    const bucket = Math.floor(Date.now() / windowMs) * windowMs;
    const identity = crypto.createHmac("sha256", INDEX_KEY)
      .update(scope + ":" + String(req.ip || "unknown") + ":" + bucket)
      .digest("hex");
    const result = await pool.query(
      "INSERT INTO api_rate_limits(key_hash,bucket_start,hits) VALUES($1,to_timestamp($2 / 1000.0),1) ON CONFLICT(key_hash,bucket_start) DO UPDATE SET hits=api_rate_limits.hits+1 RETURNING hits",
      [identity, bucket]
    );
    if (result.rows[0].hits > limit) {
      res.setHeader("Retry-After", String(Math.ceil((bucket + windowMs - Date.now()) / 1000)));
      return res.status(429).json({ error: "Too many requests. Wait a little and try again." });
    }
    next();
  });
}
function csrfToken(req) {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(32).toString("base64url");
  return req.session.csrf;
}
function requireCsrf(req, res, next) {
  const token = req.get("x-csrf-token");
  if (!token || !req.session.csrf ||
      Buffer.byteLength(token) !== Buffer.byteLength(req.session.csrf) ||
      !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(req.session.csrf))) {
    return res.status(403).json({ error: "Your session expired. Refresh the page and try again." });
  }
  next();
}
function requireAdmin(req, res, next) {
  if (!req.session.adminId) return res.status(401).json({ error: "Please sign in again." });
  next();
}
function newReference() {
  return `RDC-${istClock().day.slice(2).replaceAll("-", "")}-${crypto.randomBytes(8).toString("hex").toUpperCase()}`;
}
async function audit(client, reference, actor, action, details = "") {
  await client.query(
    "INSERT INTO appointment_events(reference,actor,action,details) VALUES($1,$2,$3,$4)",
    [reference, actor, action, encryptField(details)]
  );
}
async function withTransaction(work) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await work(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
function safeAppointment(row) {
  return {
    reference: row.reference,
    name: decryptField(row.patient_name),
    phone: decryptField(row.phone),
    email: decryptField(row.email),
    age: Number(decryptField(row.age)),
    service: decryptField(row.service),
    day: typeof row.day === "string" ? row.day : row.day.toISOString().slice(0, 10),
    start: row.start_time,
    end: row.end_time,
    reason: decryptField(row.reason),
    status: row.status,
    adminNote: decryptField(row.admin_note),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}
function findVerifiedRow(reference, code) {
  return typeof reference === "string" &&
    /^RDC-[0-9]{6}-[A-F0-9]{16}$/.test(reference) &&
    typeof code === "string" && code.length >= 20 && code.length <= 30;
}
async function getAppointment(reference) {
  const result = await pool.query("SELECT * FROM appointments WHERE reference=$1", [reference]);
  return result.rows[0] || null;
}
function formatTime(value) {
  const [hour, minute] = value.split(":").map(Number);
  return new Intl.DateTimeFormat("en-IN", {
    hour: "numeric", minute: "2-digit", hour12: true, timeZone: "UTC"
  }).format(new Date(Date.UTC(2020, 0, 1, hour, minute)));
}
function formatDate(value) {
  const day = typeof value === "string" ? value : value.toISOString().slice(0, 10);
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC"
  }).format(new Date(day + "T12:00:00Z"));
}
function pdfBuffer(appointment, clinic) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4", margin: 42,
      info: {
        Title: `Appointment confirmation ${appointment.reference}`,
        Author: clinic.name,
        Subject: "Patient appointment confirmation"
      }
    });
    const chunks = [];
    doc.on("data", chunk => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    const W = 595.28;
    const left = 42;
    const contentW = W - left * 2;
    const phoneDigits = String(clinic.phone || "").replace(/\D/g, "");
    const phoneDisplay = phoneDigits.length === 10
      ? `+91 ${phoneDigits.slice(0,5)} ${phoneDigits.slice(5)}`
      : phoneDigits ? `+${phoneDigits}` : "Please contact the clinic";
    const status = appointment.status === "CONFIRMED"
      ? { label: "APPOINTMENT CONFIRMED", ink: "#17634f", fill: "#e7f4ed", note: "Your selected appointment time is reserved." }
      : appointment.status === "CANCELLED"
        ? { label: "APPOINTMENT CANCELLED", ink: "#914747", fill: "#faeeee", note: "This appointment is cancelled. Contact the clinic if you need assistance." }
        : appointment.status === "REJECTED"
          ? { label: "REQUEST NOT APPROVED", ink: "#914747", fill: "#faeeee", note: "This request was not approved. Contact the clinic for assistance." }
          : { label: "REQUEST RECEIVED", ink: "#8a6425", fill: "#fbf3e2", note: "Your request is awaiting clinic review. The selected time is not yet confirmed." };

    const smallLabel = (label, x, y, width = 220) => {
      doc.fillColor("#6b818d").font("Helvetica-Bold").fontSize(7.5)
        .text(label.toUpperCase(), x, y, { width, characterSpacing: 0.45 });
    };
    const value = (text, x, y, width = 220, size = 10.5) => {
      doc.fillColor("#18394e").font("Helvetica").fontSize(size)
        .text(String(text || "—"), x, y, { width, lineGap: 2 });
    };
    const field = (label, text, x, y, width = 230) => {
      smallLabel(label, x, y, width);
      value(text, x, y + 14, width, 10.5);
    };

    // Branded masthead.
    doc.rect(0, 0, W, 154).fill("#102f49");
    doc.circle(545, 32, 102).fill("#16475a");
    doc.circle(545, 32, 72).lineWidth(1).strokeColor("#4b9a91").stroke();
    doc.roundedRect(left, 31, 48, 48, 12).fill("#e5f3ec");
    doc.fillColor("#0d6670").font("Helvetica-Bold").fontSize(16).text("R+", left + 11, 47);
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(17)
      .text(String(clinic.name || "Clinic").toUpperCase(), 105, 34, { width: 405 });
    doc.fillColor("#bfe0d8").font("Helvetica").fontSize(8.5)
      .text("DERMATOLOGY CARE  /  PATIENT APPOINTMENT SERVICES", 105, 60, { width: 420 });
    doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(23).text("Appointment confirmation", left, 98);
    doc.fillColor("#d0e4e2").font("Helvetica").fontSize(8.5)
      .text(clinic.address || "Street address pending verification · Coimbatore, Tamil Nadu", left, 130, { width: 360 });
    doc.fillColor("#d0e4e2").font("Helvetica").fontSize(8.5)
      .text(phoneDisplay, 420, 130, { width: 130, align: "right" });

    // Status and reference.
    doc.roundedRect(left, 177, contentW, 43, 9).fill(status.fill);
    doc.circle(left + 19, 198, 5).fill(status.ink);
    doc.fillColor(status.ink).font("Helvetica-Bold").fontSize(10)
      .text(status.label, left + 34, 191, { width: contentW - 50 });
    doc.fillColor("#718691").font("Helvetica-Bold").fontSize(7.5)
      .text("YOUR BOOKING REFERENCE", left, 244, { characterSpacing: 0.6 });
    doc.roundedRect(left, 261, contentW, 45, 8).fill("#f0f5f7");
    doc.fillColor("#163a50").font("Helvetica-Bold").fontSize(15)
      .text(appointment.reference, left + 15, 276, { width: contentW - 30 });
    doc.fillColor("#718691").font("Helvetica").fontSize(7.5)
      .text("Keep this reference when contacting the clinic.", left, 313);

    // Patient information.
    doc.fillColor("#17384d").font("Helvetica-Bold").fontSize(12).text("Patient details", left, 349);
    doc.moveTo(left, 368).lineTo(W - left, 368).strokeColor("#dce7eb").lineWidth(1).stroke();
    field("Patient name", appointment.name, left, 386, 235);
    field("Mobile number", appointment.phone, 310, 386, 235);
    field("Age", appointment.age ? `${appointment.age} years` : "Not provided", left, 435, 235);
    field("Email address", appointment.email || "Not provided", 310, 435, 235);

    // Visit details.
    doc.fillColor("#17384d").font("Helvetica-Bold").fontSize(12).text("Your visit", left, 495);
    doc.roundedRect(left, 516, contentW, 124, 10).fill("#eaf4f1");
    field("Consultation", appointment.service, left + 16, 533, contentW - 32);
    field("Clinician", clinic.doctor || "Clinic clinician", left + 16, 568, contentW - 32);
    field("Appointment date", formatDate(appointment.day), left + 16, 605, 235);
    field("Appointment time · IST", `${formatTime(appointment.start)} – ${formatTime(appointment.end)}`, 310, 605, 225);

    // Arrival guidance.
    doc.fillColor("#17384d").font("Helvetica-Bold").fontSize(11).text("Before you arrive", left, 660);
    doc.fillColor("#5d7280").font("Helvetica").fontSize(8.5)
      .text("Please plan to arrive around 10 minutes before your scheduled time. Bring this confirmation and any previous prescriptions or reports you would like to discuss. If you need to change or cancel your visit, contact the clinic using the number above.", left, 679, { width: contentW, lineGap: 3 });
    doc.roundedRect(left, 735, contentW, 40, 8).fill(status.fill);
    doc.fillColor(status.ink).font("Helvetica-Bold").fontSize(8.5)
      .text(status.label, left + 12, 743, { width: contentW - 24 });
    doc.fillColor("#526a75").font("Helvetica").fontSize(7.5)
      .text(status.note, left + 12, 757, { width: contentW - 24 });

    doc.moveTo(left, 789).lineTo(W - left, 789).strokeColor("#dce7eb").stroke();
    const generated = new Intl.DateTimeFormat("en-IN", {
      day: "numeric", month: "short", year: "numeric",
      hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata"
    }).format(new Date());
    doc.fillColor("#7b8e97").font("Helvetica").fontSize(7)
      .text(`Generated ${generated} IST  ·  Digital appointment record  ·  Not a medical certificate or prescription`, left, 800, { width: contentW, align: "center" });
    doc.end();
  });
}
async function sendPdf(row, res, next) {
  try {
    const clinic = await publicConfig();
    const appointment = safeAppointment(row);
    const buffer = await pdfBuffer(appointment, clinic);
    res.set({
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${row.reference}-appointment.pdf"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    });
    res.send(buffer);
  } catch (error) { next(error); }
}

const app = express();
app.disable("x-powered-by");
app.set("trust proxy", 1);
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'"],
      fontSrc: ["'self'", "data:"],
      imgSrc: ["'self'", "data:"],
      connectSrc: ["'self'"],
      frameSrc: ["'self'", "https://www.google.com"],
      objectSrc: ["'none'"],
      upgradeInsecureRequests: null
    }
  },
  referrerPolicy: { policy: "strict-origin-when-cross-origin" }
}));
app.use(express.json({ limit: "16kb" }));
app.use("/api", (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
app.use((req, res, next) => ready.then(() => next()).catch(next));
app.use(session({
  name: "rdc.sid",
  secret: SESSION_SECRET,
  store: new PgSession({ pool, tableName: "session", createTableIfMissing: true }),
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true, sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 8 * 60 * 60 * 1000,
    path: "/"
  }
}));
app.use("/api/appointments", dbRateLimit("appointments", 12, 15 * 60 * 1000));
app.use("/api/patient", dbRateLimit("patient", 20, 15 * 60 * 1000));
app.use("/api/admin/login", dbRateLimit("admin-login", 8, 15 * 60 * 1000));

app.get("/api/health", asyncHandler(async (req, res) => {
  await ready;
  await pool.query("SELECT 1");
  res.json({ status: "ok", database: "connected", schemaVersion: 1 });
}));
app.get("/api/csrf", (req, res) => res.json({ token: csrfToken(req) }));
app.get("/api/config", asyncHandler(async (req, res) => res.json(await publicConfig())));
app.get("/api/availability", asyncHandler(async (req, res) => {
  const day = String(req.query.day || "");
  if (!validDate(day)) return res.status(400).json({ error: "Choose a valid date." });
  const holiday = await pool.query("SELECT label FROM holidays WHERE day=$1", [day]);
  if (holiday.rowCount) return res.json({ day, holiday: holiday.rows[0].label || "Clinic closed", slots: [] });
  const config = await publicConfig();
  const slots = await generateSlots(day, config.duration, config.schedule);
  res.json({ day, holiday: null, slots });
}));

app.post("/api/appointments", requireCsrf, asyncHandler(async (req, res) => {
  const config = await publicConfig();
  if (!config.bookingEnabled) return res.status(503).json({ error: "Online booking is temporarily unavailable while the clinic completes its required setup. Please call the clinic." });
  const body = req.body || {};
  const name = String(body.name || "").trim();
  const phone = String(body.phone || "").replace(/\s+/g, "");
  const email = String(body.email || "").trim();
  const service = String(body.service || "");
  const day = String(body.day || "");
  const start = String(body.start || "");
  const reason = String(body.reason || "").trim();
  const age = Number(body.age);
  if (name.length < 2 || name.length > 80) return res.status(400).json({ error: "Enter your name (2–80 characters)." });
  if (!/^[6-9]\d{9}$/.test(phone)) return res.status(400).json({ error: "Enter a valid 10-digit Indian mobile number." });
  if (email && (email.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) return res.status(400).json({ error: "Enter a valid email address, or leave it blank." });
  if (!Number.isInteger(age) || age < 1 || age > 120) return res.status(400).json({ error: "Enter an age from 1 to 120." });
  if (!(await serviceList()).includes(service)) return res.status(400).json({ error: "Choose a listed consultation concern." });
  if (!validDate(day) || day < istClock().day || day > dateAfter(istClock().day, 90)) return res.status(400).json({ error: "Choose a date within the next 90 days." });
  if (typeof body.consent !== "boolean" || !body.consent || typeof body.terms !== "boolean" || !body.terms) return res.status(400).json({ error: "Please accept the privacy and booking terms." });
  if (reason.length > 240) return res.status(400).json({ error: "Keep the optional reason under 240 characters." });

  const duration = config.duration;
  const slot = (await generateSlots(day, duration, config.schedule)).find(x => x.start === start && x.available);
  if (!slot) return res.status(409).json({ error: "That time is no longer available. Choose another slot." });
  const reference = newReference();
  const accessCode = crypto.randomBytes(16).toString("base64url");
  const privacyNoticeHash = crypto.createHash("sha256").update(config.privacyNotice, "utf8").digest("hex");
  const phoneIndex = searchIndex(phone);
  const serviceIndex = searchIndex(service);
  try {
    await withTransaction(async client => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [day]);
      const holiday = await client.query("SELECT 1 FROM holidays WHERE day=$1", [day]);
      if (holiday.rowCount) throw Object.assign(new Error("The clinic is closed on that date."), { code: "HOLIDAY" });
      const conflict = await client.query(
        "SELECT 1 FROM appointments WHERE day=$1 AND status IN ('REQUEST_RECEIVED','CONFIRMED') AND start_time < $2 AND end_time > $3 LIMIT 1",
        [day, slot.end, slot.start]
      );
      if (conflict.rowCount) throw Object.assign(new Error("That time was just booked."), { code: "SLOT_CONFLICT" });
      const blocked = await client.query(
        "SELECT 1 FROM blocked_slots WHERE day=$1 AND start_time < $2 AND end_time > $3 LIMIT 1",
        [day, slot.end, slot.start]
      );
      if (blocked.rowCount) throw Object.assign(new Error("That time has just been blocked by the clinic."), { code: "SLOT_CONFLICT" });
      const duplicate = await client.query(
        "SELECT 1 FROM appointments WHERE phone_index=$1 AND day=$2 AND service_index=$3 AND status IN ('REQUEST_RECEIVED','CONFIRMED') LIMIT 1",
        [phoneIndex, day, serviceIndex]
      );
      if (duplicate.rowCount) throw Object.assign(new Error("An active booking for this consultation already exists on that day."), { code: "DUPLICATE_REQUEST" });
      await client.query(
        `INSERT INTO appointments(reference,access_hash,patient_name,patient_name_index,phone,phone_index,email,age,service,service_index,day,start_time,end_time,reason,privacy_notice_hash,privacy_consent_at,status)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,now(),'CONFIRMED')`,
        [reference, hashAccess(accessCode), encryptField(name), searchIndex(name), encryptField(phone), phoneIndex, encryptField(email), encryptField(age), encryptField(service), serviceIndex, day, slot.start, slot.end, encryptField(reason), privacyNoticeHash]
      );
      await audit(client, reference, "patient", "CONFIRMED", `Patient booked online; approved privacy notice SHA-256: ${privacyNoticeHash}.`);
    });
  } catch (error) {
    if (["SLOT_CONFLICT", "DUPLICATE_REQUEST", "HOLIDAY"].includes(error.code)) return res.status(409).json({ error: error.message });
    if (error.code === "23505") return res.status(409).json({ error: "That time was just booked. Choose another slot." });
    throw error;
  }
  const appointment = await getAppointment(reference);
  res.status(201).json({
    appointment: safeAppointment(appointment),
    accessCode,
    notifications: "No email or WhatsApp message was sent. Contact the clinic using the number shown on this site."
  });
}));

app.post("/api/patient/lookup", requireCsrf, asyncHandler(async (req, res) => {
  const reference = String(req.body?.reference || "").trim().toUpperCase();
  const code = String(req.body?.accessCode || "");
  if (!findVerifiedRow(reference, code)) return res.status(404).json({ error: "We could not verify those details. Check the reference and access code." });
  const row = await getAppointment(reference);
  if (!row || !sameHash(row.access_hash, hashAccess(code))) return res.status(404).json({ error: "We could not verify those details. Check the reference and access code." });
  res.json({ appointment: safeAppointment(row) });
}));
app.post("/api/patient/document", requireCsrf, asyncHandler(async (req, res, next) => {
  const reference = String(req.body?.reference || "").trim().toUpperCase();
  const code = String(req.body?.accessCode || "");
  if (!findVerifiedRow(reference, code)) return res.status(404).json({ error: "We could not verify those details." });
  const row = await getAppointment(reference);
  if (!row || !sameHash(row.access_hash, hashAccess(code))) return res.status(404).json({ error: "We could not verify those details." });
  await sendPdf(row, res, next);
}));

app.post("/api/admin/login", requireCsrf, asyncHandler(async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  const password = String(req.body?.password || "");
  const result = await pool.query("SELECT * FROM admins WHERE email=$1", [email]);
  const admin = result.rows[0];
  const [saltHex, hashHex] = String(admin?.password_hash || "").split(":");
  let valid = false;
  if (saltHex && hashHex && password.length <= 200) {
    const actual = crypto.scryptSync(password, Buffer.from(saltHex, "hex"), 64).toString("hex");
    valid = sameHash(actual, hashHex);
  }
  if (!admin || !valid) return res.status(401).json({ error: "Email or password is incorrect." });
  req.session.regenerate(error => {
    if (error) return res.status(500).json({ error: "Unable to start a secure session." });
    req.session.adminId = admin.id;
    req.session.adminEmail = admin.email;
    req.session.csrf = crypto.randomBytes(32).toString("base64url");
    pool.query("UPDATE admins SET last_login_at=now() WHERE id=$1", [admin.id])
      .then(() => req.session.save(saveError => saveError
        ? res.status(500).json({ error: "Unable to save your session." })
        : res.json({ email: admin.email, csrf: req.session.csrf })))
      .catch(() => res.status(500).json({ error: "Unable to update the staff sign-in record." }));
  });
}));
app.get("/api/admin/me", (req, res) => req.session.adminId
  ? res.json({ email: req.session.adminEmail })
  : res.status(401).json({ error: "Not signed in." }));
app.post("/api/admin/logout", requireAdmin, requireCsrf, (req, res) => {
  req.session.destroy(error => {
    if (error) return res.status(500).json({ error: "Unable to end this session." });
    res.clearCookie("rdc.sid", { path: "/" });
    res.json({ ok: true });
  });
});

app.get("/api/admin/appointments", requireAdmin, asyncHandler(async (req, res) => {
  const status = String(req.query.status || "");
  const term = String(req.query.q || "").trim().slice(0, 100);
  const day = String(req.query.day || "");
  const clauses = [];
  const args = [];
  if (["REQUEST_RECEIVED", "CONFIRMED", "REJECTED", "CANCELLED"].includes(status)) { args.push(status); clauses.push("status=$" + args.length); }
  if (validDate(day)) { args.push(day); clauses.push("day=$" + args.length); }
  const where = clauses.length ? "WHERE " + clauses.join(" AND ") : "";
  const rows = await pool.query("SELECT *,day::text AS day_text FROM appointments " + where + " ORDER BY day DESC,start_time DESC LIMIT 500", args);
  const appointments = rows.rows.map(row => safeAppointment({ ...row, day: row.day_text }))
    .filter(appointment => !term || [appointment.name, appointment.phone, appointment.reference]
      .some(value => String(value || "").toLocaleLowerCase("en-IN").includes(term.toLocaleLowerCase("en-IN"))));
  const stats = await pool.query("SELECT status,count(*)::int AS count FROM appointments GROUP BY status");
  res.json({ appointments: appointments.slice(0, 300), stats: stats.rows });
}));
app.get("/api/admin/appointments/:ref", requireAdmin, asyncHandler(async (req, res) => {
  const row = await getAppointment(req.params.ref);
  if (!row) return res.status(404).json({ error: "Appointment not found." });
  const events = await pool.query("SELECT actor,action,details,created_at AS \"createdAt\" FROM appointment_events WHERE reference=$1 ORDER BY id DESC", [row.reference]);
  res.json({ appointment: safeAppointment(row), events: events.rows.map(event => ({ ...event, details: decryptField(event.details) })) });
}));
app.get("/api/admin/appointments/:ref/document", requireAdmin, asyncHandler(async (req, res, next) => {
  const row = await getAppointment(req.params.ref);
  if (!row) return res.status(404).json({ error: "Appointment not found." });
  await sendPdf(row, res, next);
}));
app.delete("/api/admin/appointments/:ref", requireAdmin, requireCsrf, asyncHandler(async (req, res) => {
  const result = await pool.query("DELETE FROM appointments WHERE reference=$1 RETURNING reference", [req.params.ref]);
  if (!result.rowCount) return res.status(404).json({ error: "Appointment not found." });
  res.json({ ok: true });
}));
app.post("/api/admin/appointments/:ref/status", requireAdmin, requireCsrf, asyncHandler(async (req, res) => {
  const status = String(req.body?.status || "");
  const note = String(req.body?.note || "");
  if (!["CANCELLED", "REJECTED"].includes(status) || note.length > 300) return res.status(400).json({ error: "Invalid status or note." });
  const row = await getAppointment(req.params.ref);
  if (!row) return res.status(404).json({ error: "Appointment not found." });
  if (row.status !== "CONFIRMED" && row.status !== "REQUEST_RECEIVED") return res.status(409).json({ error: "This appointment is already closed." });
  await withTransaction(async client => {
    await client.query("UPDATE appointments SET status=$1,admin_note=$2,updated_at=now() WHERE reference=$3", [status, encryptField(note), row.reference]);
    await audit(client, row.reference, req.session.adminEmail, status, note);
  });
  res.json({ appointment: safeAppointment(await getAppointment(row.reference)), notification: "No message was sent. Staff must contact the patient directly." });
}));
app.post("/api/admin/appointments/:ref/reschedule", requireAdmin, requireCsrf, asyncHandler(async (req, res) => {
  const day = String(req.body?.day || "");
  const start = String(req.body?.start || "");
  const row = await getAppointment(req.params.ref);
  if (!row) return res.status(404).json({ error: "Appointment not found." });
  if (!["REQUEST_RECEIVED", "CONFIRMED"].includes(row.status)) return res.status(409).json({ error: "Only an active appointment can be rescheduled." });
  if (!validDate(day) || day < istClock().day || day > dateAfter(istClock().day, 90)) return res.status(400).json({ error: "Choose a date within the next 90 days." });
  const config = await publicConfig();
  const slot = (await generateSlots(day, config.duration, config.schedule)).find(x => x.start === start && x.available);
  if (!slot) return res.status(409).json({ error: "That time is unavailable." });
  await withTransaction(async client => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [day]);
    const holiday = await client.query("SELECT 1 FROM holidays WHERE day=$1", [day]);
    if (holiday.rowCount) throw Object.assign(new Error("The clinic is closed on that date."), { status: 409 });
    const blocked = await client.query("SELECT 1 FROM blocked_slots WHERE day=$1 AND start_time<$2 AND end_time>$3 LIMIT 1", [day, slot.end, slot.start]);
    if (blocked.rowCount) throw Object.assign(new Error("That time has been blocked by the clinic."), { status: 409 });
    const conflict = await client.query("SELECT 1 FROM appointments WHERE reference<>$1 AND day=$2 AND status IN ('REQUEST_RECEIVED','CONFIRMED') AND start_time<$3 AND end_time>$4 LIMIT 1", [row.reference, day, slot.end, slot.start]);
    if (conflict.rowCount) throw Object.assign(new Error("That time was just booked."), { code: "SLOT_CONFLICT" });
    await client.query("UPDATE appointments SET day=$1,start_time=$2,end_time=$3,updated_at=now() WHERE reference=$4", [day, slot.start, slot.end, row.reference]);
    await audit(client, row.reference, req.session.adminEmail, "RESCHEDULED", `${row.day} ${row.start_time} to ${day} ${slot.start}; clinic staff must contact the patient.`);
  }).catch(error => {
    if (error.code === "SLOT_CONFLICT") throw Object.assign(error, { status: 409 });
    throw error;
  });
  res.json({ appointment: safeAppointment(await getAppointment(row.reference)), notification: "No message was sent. Staff must contact the patient directly." });
}));

app.get("/api/admin/settings", requireAdmin, asyncHandler(async (req, res) => {
  const values = await allSettings();
  const holidays = await pool.query("SELECT day::text AS day,label FROM holidays ORDER BY day");
  res.json({ settings: values, holidays: holidays.rows });
}));
app.get("/api/admin/blocked-slots", requireAdmin, asyncHandler(async (req, res) => {
  const result = await pool.query("SELECT day::text AS day,start_time AS start,end_time AS \"end\",reason FROM blocked_slots ORDER BY day,start_time");
  res.json({ blocked: result.rows });
}));
app.put("/api/admin/settings", requireAdmin, requireCsrf, asyncHandler(async (req, res) => {
  const body = req.body || {};
  const phone = String(body.phone || "").replace(/\s+/g, "");
  const whatsapp = String(body.whatsapp || "").replace(/\s+/g, "");
  const duration = Number(body.duration);
  if (!/^\d{10,15}$/.test(phone) || !/^\d{10,15}$/.test(whatsapp)) return res.status(400).json({ error: "Enter valid phone numbers (10–15 digits)." });
  if (!Number.isInteger(duration) || duration < 15 || duration > 240) return res.status(400).json({ error: "Slot duration must be 15 to 240 minutes." });
  const schedule = {};
  for (let day = 0; day < 7; day++) {
    const plan = body.schedule?.[day];
    if (!plan || plan.open === "" || plan.close === "") continue;
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(plan.open) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(plan.close) || toMinutes(plan.open) >= toMinutes(plan.close) || toMinutes(plan.open) % 15 || toMinutes(plan.close) % 15) return res.status(400).json({ error: "Set valid 15-minute opening and closing times, or leave a day closed." });
    schedule[day] = { open: plan.open, close: plan.close };
  }
  const active = await pool.query("SELECT day::text AS day,start_time,end_time FROM appointments WHERE status IN ('REQUEST_RECEIVED','CONFIRMED') AND day >= $1", [istClock().day]);
  for (const appointment of active.rows) {
    const plan = schedule[new Date(appointment.day + "T00:00:00Z").getUTCDay()];
    if (!plan || appointment.start_time < plan.open || appointment.end_time > plan.close) return res.status(409).json({ error: `Existing active appointment on ${appointment.day} falls outside those hours. Reschedule or resolve it first.` });
  }
  const address = String(body.address || "").trim().slice(0, 240);
  const locationVerified = body.locationVerified === true;
  const locationNote = String(body.locationNote || "").trim().slice(0, 240);
  const latitude = String(body.latitude ?? await setting("location_latitude")).trim();
  const longitude = String(body.longitude ?? await setting("location_longitude")).trim();
  if ((latitude && !Number.isFinite(Number(latitude))) || (longitude && !Number.isFinite(Number(longitude))) || Boolean(latitude) !== Boolean(longitude) || (latitude && (Math.abs(Number(latitude)) > 90 || Math.abs(Number(longitude)) > 180))) return res.status(400).json({ error: "Enter a valid latitude and longitude together, or leave both blank." });
  if (locationVerified && (!latitude || !longitude)) return res.status(400).json({ error: "Add and verify both map coordinates before confirming the clinic location." });
  const privacyNotice = String(body.privacyNotice || "").trim();
  const retentionDays = Number(body.retentionDays);
  const privacyNoticeApproved = body.privacyNoticeApproved === true && privacyNotice.length >= 100;
  const retentionPolicyApproved = body.retentionPolicyApproved === true && retentionDays >= 30 && retentionDays <= 3650;
  if (privacyNotice.length > 5000) return res.status(400).json({ error: "Privacy notice must be 5,000 characters or fewer." });
  if (!Number.isInteger(retentionDays) || (retentionDays !== 0 && (retentionDays < 30 || retentionDays > 3650))) return res.status(400).json({ error: "Retention must be disabled (0) or set to 30–3,650 days." });
  const doctor = String(body.doctorName || await setting("doctor_name")).trim();
  const experience = Number(body.experienceYears ?? await setting("doctor_experience_years"));
  const qualifications = String(body.qualifications || await setting("doctor_qualifications")).trim();
  const doctorVerified = body.doctorVerified === true && !/pending verification/i.test(qualifications);
  if (doctor.length < 3 || doctor.length > 100 || !Number.isInteger(experience) || experience < 0 || experience > 70 || qualifications.length < 5 || qualifications.length > 300) return res.status(400).json({ error: "Check the doctor profile fields. Add credentials only after verifying them." });
  const services = Array.isArray(body.services) ? [...new Set(body.services.map(x => String(x).trim()).filter(Boolean))] : await serviceList();
  if (!services.length || services.length > 30 || services.some(x => x.length < 2 || x.length > 80)) return res.status(400).json({ error: "Add 1 to 30 consultation reasons, each 2 to 80 characters long." });
  const entries = {
    clinic_phone: phone, whatsapp_phone: whatsapp, slot_duration_minutes: String(duration),
    schedule_json: JSON.stringify(schedule), clinic_address: address, location_note: locationNote,
    location_status: address && locationVerified ? "verified" : "pending", location_latitude: latitude,
    location_longitude: longitude, privacy_notice: privacyNotice,
    record_retention_days: String(retentionDays), doctor_name: doctor,
    doctor_experience_years: String(experience), doctor_qualifications: qualifications,
    doctor_verified: String(doctorVerified), privacy_notice_approved: String(privacyNoticeApproved),
    retention_policy_approved: String(retentionPolicyApproved),
    services_json: JSON.stringify(services)
  };
  await withTransaction(async client => {
    for (const [key, value] of Object.entries(entries)) {
      await client.query("INSERT INTO settings(key,value) VALUES($1,$2) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=now()", [key, value]);
    }
  });
  res.json({ settings: await allSettings() });
}));
app.post("/api/admin/holidays", requireAdmin, requireCsrf, asyncHandler(async (req, res) => {
  const day = String(req.body?.day || "");
  const label = String(req.body?.label || "").trim().slice(0, 80);
  if (!validDate(day)) return res.status(400).json({ error: "Choose a valid date." });
  await withTransaction(async client => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [day]);
    const active = await client.query("SELECT 1 FROM appointments WHERE day=$1 AND status IN ('REQUEST_RECEIVED','CONFIRMED') LIMIT 1", [day]);
    if (active.rowCount) throw Object.assign(new Error("Resolve or reschedule active appointments on this date before adding a holiday."), { status: 409 });
    await client.query("INSERT INTO holidays(day,label) VALUES($1,$2) ON CONFLICT(day) DO UPDATE SET label=excluded.label", [day, label]);
  });
  const holidays = await pool.query("SELECT day::text AS day,label FROM holidays ORDER BY day");
  res.json({ holidays: holidays.rows });
}));
app.delete("/api/admin/holidays/:day", requireAdmin, requireCsrf, asyncHandler(async (req, res) => {
  if (!validDate(req.params.day)) return res.status(400).json({ error: "Invalid date." });
  await pool.query("DELETE FROM holidays WHERE day=$1", [req.params.day]);
  res.json({ ok: true });
}));
app.post("/api/admin/blocked-slots", requireAdmin, requireCsrf, asyncHandler(async (req, res) => {
  const day = String(req.body?.day || "");
  const start = String(req.body?.start || "");
  const reason = String(req.body?.reason || "").trim().slice(0, 100);
  if (!validDate(day) || !/^\d\d:\d\d$/.test(start)) return res.status(400).json({ error: "Choose a valid date and time." });
  const config = await publicConfig();
  const slot = (await generateSlots(day, config.duration, config.schedule)).find(x => x.start === start);
  if (!slot) return res.status(400).json({ error: "That time is outside the configured schedule." });
  await withTransaction(async client => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [day]);
    const active = await client.query("SELECT 1 FROM appointments WHERE day=$1 AND status IN ('REQUEST_RECEIVED','CONFIRMED') AND start_time<$2 AND end_time>$3 LIMIT 1", [day, slot.end, slot.start]);
    if (active.rowCount) throw Object.assign(new Error("An active appointment overlaps this slot."), { status: 409 });
    await client.query("INSERT INTO blocked_slots(day,start_time,end_time,reason) VALUES($1,$2,$3,$4) ON CONFLICT(day,start_time) DO UPDATE SET end_time=excluded.end_time,reason=excluded.reason", [day, start, slot.end, reason]);
  }).catch(error => { if (error.status) throw error; throw error; });
  res.json({ ok: true });
}));
app.delete("/api/admin/blocked-slots", requireAdmin, requireCsrf, asyncHandler(async (req, res) => {
  const day = String(req.body?.day || "");
  const start = String(req.body?.start || "");
  if (!validDate(day) || !/^\d\d:\d\d$/.test(start)) return res.status(400).json({ error: "Choose a valid date and time." });
  await pool.query("DELETE FROM blocked_slots WHERE day=$1 AND start_time=$2", [day, start]);
  res.json({ ok: true });
}));

app.get("/api/maintenance/retention", asyncHandler(async (req, res) => {
  const secret = process.env.CRON_SECRET || "";
  if (!secret || !sameHash(req.get("authorization") || "", `Bearer ${secret}`)) return res.status(401).json({ error: "Unauthorized." });
  await pool.query("DELETE FROM api_rate_limits WHERE bucket_start < now() - interval '2 days'");
  await pool.query('DELETE FROM "session" WHERE expire < now()');
  const days = Number(await setting("record_retention_days")) || 0;
  if (days < 30 || days > 3650) return res.json({ deleted: 0, message: "Retention cleanup is not configured.", rateLimitBucketsPruned: true });
  const cutoff = dateAfter(istClock().day, -days);
  const result = await pool.query("DELETE FROM appointments WHERE day < $1", [cutoff]);
  res.json({ deleted: result.rowCount, rateLimitBucketsPruned: true });
}));

app.get("/admin", (req, res) => res.sendFile(path.join(__dirname, "public", "admin.html")));
app.get("/manage", (req, res) => res.sendFile(path.join(__dirname, "public", "manage.html")));
app.get("/", (req, res) => res.sendFile(path.join(__dirname, "public", "index.html")));
app.use(express.static(path.join(__dirname, "public"), { etag: true, maxAge: process.env.NODE_ENV === "production" ? "1h" : 0 }));
app.use((req, res) => req.path.startsWith("/api/") ? res.status(404).json({ error: "Not found." }) : res.status(404).sendFile(path.join(__dirname, "public", "index.html")));
app.use((error, req, res, next) => {
  console.error(new Date().toISOString(), req.method, req.path, error.stack || error);
  if (res.headersSent) return next(error);
  res.status(error.status || 500).json({ error: error.status ? error.message : "Something went wrong. Please try again." });
});

module.exports = app;
module.exports.pool = pool;
module.exports.ready = ready;
if (require.main === module) {
  const server = app.listen(PORT, HOST, () => console.log(`Ramkumar Dermo Clinic listening on http://${HOST}:${PORT}`));
  const stop = () => server.close(async () => { await pool.end(); process.exit(0); });
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
