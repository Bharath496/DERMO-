"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
require("dotenv").config({ path: path.resolve(__dirname, ".env") });
const express = require("express");
const session = require("express-session");
const rateLimit = require("express-rate-limit").rateLimit;
const helmet = require("helmet");
const Database = require("better-sqlite3");
const PDFDocument = require("pdfkit");

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || (process.env.ALTARE === "1" ? "0.0.0.0" : "127.0.0.1");
const DATA_DIR = process.env.WEENY_DATA_DIR || path.join(__dirname, ".data");
const DATA_FILE = path.resolve(
  process.env.DATABASE_FILE || path.join(DATA_DIR, "clinic.sqlite"),
);
fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
function developmentSecrets() {
  if (process.env.NODE_ENV === "production") return {};
  const file = path.join(path.dirname(DATA_FILE), "dev-secrets.json");
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    let changed = false;
    for (const name of ["session", "encryption", "backup"])
      if (!value[name]) {
        value[name] =
          name === "session"
            ? crypto.randomBytes(48).toString("base64url")
            : crypto.randomBytes(32).toString("base64");
        changed = true;
      }
    if (changed)
      fs.writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
    return value;
  } catch (e) {
    if (e.code !== "ENOENT")
      throw new Error("Local development secrets could not be read.");
  }
  const value = {
    session: crypto.randomBytes(48).toString("base64url"),
    encryption: crypto.randomBytes(32).toString("base64"),
    backup: crypto.randomBytes(32).toString("base64"),
  };
  try {
    const fd = fs.openSync(file, "wx", 0o600);
    fs.writeFileSync(fd, JSON.stringify(value, null, 2));
    fs.closeSync(fd);
    return value;
  } catch (e) {
    if (e.code === "EEXIST") return JSON.parse(fs.readFileSync(file, "utf8"));
    throw e;
  }
}
const devSecrets = developmentSecrets();
const SESSION_SECRET = process.env.SESSION_SECRET || devSecrets.session || "";
if (SESSION_SECRET.length < 32)
  throw new Error("SESSION_SECRET must contain at least 32 characters.");
const DATA_KEY_SOURCE =
  process.env.DATA_ENCRYPTION_KEY || devSecrets.encryption || "";
const DATA_KEY = Buffer.from(DATA_KEY_SOURCE, "base64");
if (DATA_KEY.length !== 32)
  throw new Error("Set DATA_ENCRYPTION_KEY to a base64-encoded 32-byte key.");
const BACKUP_KEY_SOURCE =
  process.env.BACKUP_ENCRYPTION_KEY || devSecrets.backup || "";
const BACKUP_KEY = Buffer.from(BACKUP_KEY_SOURCE, "base64");
if (BACKUP_KEY.length !== 32)
  throw new Error("Set BACKUP_ENCRYPTION_KEY to a base64-encoded 32-byte key.");
const ENC_KEY = crypto
  .createHash("sha256")
  .update("rdc:field-encryption:")
  .update(DATA_KEY)
  .digest();
const INDEX_KEY = crypto
  .createHash("sha256")
  .update("rdc:search-index:")
  .update(DATA_KEY)
  .digest();
const dummySalt = crypto.randomBytes(16);
const DUMMY_ADMIN_HASH = `${dummySalt.toString("hex")}:${crypto.scryptSync("not-a-real-administrator-password", dummySalt, 64).toString("hex")}`;
const db = new Database(DATA_FILE);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");
db.pragma("busy_timeout = 5000");
db.exec(
  "CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT(datetime('now')));",
);
if (!db.prepare("SELECT 1 FROM schema_migrations WHERE version=1").get()) {
  db.transaction(() => {
    db.exec(
      fs.readFileSync(
        path.join(__dirname, "migrations", "001_initial.sql"),
        "utf8",
      ),
    );
    db.prepare("INSERT INTO schema_migrations(version) VALUES(1)").run();
  }).immediate();
}
if (!db.prepare("SELECT 1 FROM schema_migrations WHERE version=2").get()) {
  db.transaction(() => {
    db.exec(
      fs.readFileSync(
        path.join(__dirname, "migrations", "002_blocked_slot_duration.sql"),
        "utf8",
      ),
    );
    db.prepare("INSERT INTO schema_migrations(version) VALUES(2)").run();
  }).immediate();
}
if (!db.prepare("SELECT 1 FROM schema_migrations WHERE version=3").get()) {
  db.transaction(() => {
    db.exec(
      fs.readFileSync(
        path.join(__dirname, "migrations", "003_single_consultation.sql"),
        "utf8",
      ),
    );
    db.prepare("INSERT INTO schema_migrations(version) VALUES(3)").run();
  }).immediate();
}
if (!db.prepare("SELECT 1 FROM schema_migrations WHERE version=4").get()) {
  db.transaction(() => {
    db.exec(
      fs.readFileSync(
        path.join(__dirname, "migrations", "004_hide_consultation_fee.sql"),
        "utf8",
      ),
    );
    db.prepare("INSERT INTO schema_migrations(version) VALUES(4)").run();
  }).immediate();
}
if (!db.prepare("SELECT 1 FROM schema_migrations WHERE version=5").get()) {
  db.transaction(() => {
    db.exec(fs.readFileSync(path.join(__dirname, "migrations", "005_skin_concerns.sql"), "utf8"));
    db.prepare("INSERT INTO schema_migrations(version) VALUES(5)").run();
  }).immediate();
}
if (!db.prepare("SELECT 1 FROM schema_migrations WHERE version=6").get()) {
  db.transaction(() => {
    db.exec(fs.readFileSync(path.join(__dirname, "migrations", "006_verified_premises.sql"), "utf8"));
    db.prepare("INSERT INTO schema_migrations(version) VALUES(6)").run();
  }).immediate();
}

const DEFAULT_SERVICES = [
  "Heat rash / skin allergy",
  "Skin rash / itching",
  "Acne / acne marks",
  "Eczema / dermatitis",
  "Psoriasis",
  "Pigmentation / dark spots",
  "Hair fall / scalp concerns",
  "Skin infection concern",
  "Nail concern",
  "Cosmetic skin concern",
  "Other skin concern",
];

const defaults = {
  clinic_phone: "6369766926",
  whatsapp_phone: "6369766926",
  doctor_name: "Dr. Ramkumar",
  doctor_experience_years: "15",
  doctor_qualifications:
    "Qualifications and registration details pending verification.",
  consultation_fee_paise: "0",
  slot_duration_minutes: "60",
  clinic_address:
    "725B, First Floor, SR Complex, above South Indian Bank, Avinashi Road, Coimbatore - 641018",
  location_status: "verified",
  location_note: "Clinic premises and map pin supplied by an authorised clinic representative.",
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
    6: { open: "10:00", close: "15:00" },
  }),
};
const insertSetting = db.prepare(
  "INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)",
);
for (const [key, value] of Object.entries(defaults))
  insertSetting.run(key, value);

const getSetting = db.prepare("SELECT value FROM settings WHERE key=?");
function setting(key) {
  return getSetting.get(key)?.value ?? defaults[key] ?? "";
}
function serviceList() {
  return JSON.parse(setting("services_json"));
}
function settingsObject() {
  return Object.fromEntries(
    db
      .prepare(
        "SELECT key,value FROM settings WHERE key<>'consultation_fee_paise'",
      )
      .all()
      .map((x) => [x.key, x.value]),
  );
}
function encryptField(value) {
  const text = String(value ?? "");
  if (!text) return "";
  const nonce = crypto.randomBytes(12),
    cipher = crypto.createCipheriv("aes-256-gcm", ENC_KEY, nonce),
    encrypted = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return `v1:${nonce.toString("hex")}:${cipher.getAuthTag().toString("hex")}:${encrypted.toString("base64")}`;
}
function decryptField(value) {
  if (value === null || value === undefined || value === "") return "";
  if (!String(value).startsWith("v1:")) return String(value);
  const [, nonce, tag, payload] = String(value).split(":");
  try {
    const decipher = crypto.createDecipheriv(
      "aes-256-gcm",
      ENC_KEY,
      Buffer.from(nonce, "hex"),
    );
    decipher.setAuthTag(Buffer.from(tag, "hex"));
    return Buffer.concat([
      decipher.update(Buffer.from(payload, "base64")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new Error(
      "Unable to decrypt clinic data. Check DATA_ENCRYPTION_KEY and restore the matching backup.",
    );
  }
}
function searchIndex(value) {
  return crypto
    .createHmac("sha256", INDEX_KEY)
    .update(
      String(value || "")
        .normalize("NFKC")
        .trim()
        .toLocaleLowerCase("en-IN")
        .replace(/\s+/g, " "),
    )
    .digest("hex");
}
function validDate(s) {
  return (
    typeof s === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(s) &&
    !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) &&
    new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s
  );
}
function toMinutes(t) {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}
function hm(n) {
  return `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
}
function istClock() {
  const p = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const x = Object.fromEntries(p.map((y) => [y.type, y.value]));
  return {
    day: `${x.year}-${x.month}-${x.day}`,
    minute: Number(x.hour) * 60 + Number(x.minute),
  };
}
function dateAfter(day, count) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + count);
  return d.toISOString().slice(0, 10);
}
function generateSlots(
  day,
  duration,
  schedule = JSON.parse(setting("schedule_json")),
) {
  if (!validDate(day) || duration < 15 || duration > 240) return [];
  const plan = schedule[new Date(`${day}T00:00:00Z`).getUTCDay()];
  if (
    !plan ||
    !/^\d\d:\d\d$/.test(plan.open) ||
    !/^\d\d:\d\d$/.test(plan.close)
  )
    return [];
  const open = toMinutes(plan.open),
    close = toMinutes(plan.close);
  if (open >= close) return [];
  const now = istClock();
  const min = day === now.day ? now.minute : -1;
  const occupied = db
    .prepare(
      "SELECT start_time,end_time FROM appointments WHERE day=? AND status IN ('REQUEST_RECEIVED','CONFIRMED')",
    )
    .all(day);
  const blocked = db
    .prepare("SELECT start_time,end_time FROM blocked_slots WHERE day=?")
    .all(day);
  const slots = [];
  for (let start = open; start + duration <= close; start += duration) {
    const key = hm(start);
    const end = hm(start + duration),
      overlap = occupied.some((x) => x.start_time < end && x.end_time > key);
    const blockOverlap = blocked.some(
      (x) => x.start_time < end && x.end_time > key,
    );
    slots.push({
      start: key,
      end,
      available: start > min && !overlap && !blockOverlap,
    });
  }
  return slots;
}
function publicConfig() {
  const retentionDays = Number(setting("record_retention_days")) || 0;
  const readiness = [];
  if (
    !setting("clinic_address").trim() ||
    setting("location_status") !== "verified"
  )
    readiness.push("Verified clinic premises address");
  if (/pending verification/i.test(setting("doctor_qualifications")))
    readiness.push("Verified doctor qualifications and registration details");
  if (setting("privacy_notice").trim().length < 100)
    readiness.push("Approved clinic privacy notice");
  if (retentionDays < 30 || retentionDays > 3650)
    readiness.push("Clinic-approved data retention period (30–3,650 days)");
  return {
    name: "Ramkumar Dermo Clinic",
    specialty: "Dermatology and skin care",
    doctor: setting("doctor_name"),
    experience: `${setting("doctor_experience_years")} years of experience`,
    qualifications: setting("doctor_qualifications"),
    phone: setting("clinic_phone"),
    whatsapp: setting("whatsapp_phone"),
    address: setting("clinic_address"),
    locationStatus: setting("location_status"),
    locationNote: setting("location_note"),
    latitude: Number(setting("location_latitude")) || null,
    longitude: Number(setting("location_longitude")) || null,
    schedule: JSON.parse(setting("schedule_json")),
    duration: Number(setting("slot_duration_minutes")) || 60,
    services: serviceList(),
    privacyNotice:
      setting("privacy_notice") ||
      "Ramkumar Dermo Clinic uses your name, mobile number and appointment details to manage your booking. Only authorised clinic staff can access this information. Contact the clinic to request access, correction or deletion. Please do not include sensitive medical history in the optional note. No email or WhatsApp notifications are configured.",
    retentionDays,
    bookingEnabled: true,
    bookingReadiness: readiness,
    notificationsConfigured: false,
  };
}

const app = express();
app.disable("x-powered-by");
if (process.env.TRUST_PROXY === "1") app.set("trust proxy", 1);
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
        imgSrc: ["'self'", "data:"],
        connectSrc: ["'self'"],
        frameSrc: ["'self'", "https://www.google.com"],
        objectSrc: ["'none'"],
        upgradeInsecureRequests: null,
      },
    },
    referrerPolicy: { policy: "no-referrer" },
  }),
);
app.use(express.json({ limit: "16kb" }));
app.use("/api", (req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});
app.use("/api", (req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  next();
});

class SQLiteSessionStore extends session.Store {
  get(sid, cb) {
    try {
      const row = db
        .prepare("SELECT data,expires_at FROM sessions WHERE sid=?")
        .get(sid);
      if (!row || row.expires_at < Date.now()) {
        db.prepare("DELETE FROM sessions WHERE sid=?").run(sid);
        return cb(null, null);
      }
      cb(null, JSON.parse(row.data));
    } catch (e) {
      cb(e);
    }
  }
  set(sid, sess, cb = () => {}) {
    try {
      const expires = sess.cookie?.expires
        ? new Date(sess.cookie.expires).getTime()
        : Date.now() + 86400000;
      db.prepare(
        "INSERT INTO sessions(sid,data,expires_at) VALUES(?,?,?) ON CONFLICT(sid) DO UPDATE SET data=excluded.data,expires_at=excluded.expires_at",
      ).run(sid, JSON.stringify(sess), expires);
      cb();
    } catch (e) {
      cb(e);
    }
  }
  destroy(sid, cb = () => {}) {
    try {
      db.prepare("DELETE FROM sessions WHERE sid=?").run(sid);
      cb();
    } catch (e) {
      cb(e);
    }
  }
  touch(sid, sess, cb = () => {}) {
    this.set(sid, sess, cb);
  }
}
app.use(
  session({
    name: "rdc.sid",
    secret: SESSION_SECRET,
    store: new SQLiteSessionStore(),
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: "strict",
      secure: process.env.NODE_ENV === "production",
      maxAge: 8 * 60 * 60 * 1000,
      path: "/",
    },
  }),
);
const publicLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-8",
  legacyHeaders: false,
});
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 8,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many attempts. Wait 15 minutes and try again." },
});
app.use("/api/appointments", publicLimiter);
app.use("/api/patient", publicLimiter);
app.use("/api/admin/login", loginLimiter);

function csrfToken(req) {
  if (!req.session.csrf)
    req.session.csrf = crypto.randomBytes(32).toString("base64url");
  return req.session.csrf;
}
function requireCsrf(req, res, next) {
  const token = req.get("x-csrf-token");
  if (
    !token ||
    !req.session.csrf ||
    Buffer.byteLength(token) !== Buffer.byteLength(req.session.csrf) ||
    !crypto.timingSafeEqual(Buffer.from(token), Buffer.from(req.session.csrf))
  )
    return res
      .status(403)
      .json({ error: "Your session expired. Refresh the page and try again." });
  next();
}
function requireAdmin(req, res, next) {
  if (!req.session.adminId)
    return res.status(401).json({ error: "Please sign in again." });
  next();
}
function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}
function hashAccess(s) {
  return crypto.createHash("sha256").update(s).digest("hex");
}
function sameHash(a, b) {
  const x = Buffer.from(a),
    y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}
function newReference() {
  return `RDC-${istClock().day.slice(2).replaceAll("-", "")}-${crypto.randomBytes(8).toString("hex").toUpperCase()}`;
}
function audit(ref, actor, action, details = "") {
  db.prepare(
    "INSERT INTO appointment_events(reference,actor,action,details) VALUES(?,?,?,?)",
  ).run(ref, actor, action, encryptField(details));
}
function purgeExpiredAppointments() {
  const days = Number(setting("record_retention_days")) || 0;
  if (days < 30 || days > 3650) return 0;
  const cutoff = dateAfter(istClock().day, -days);
  return db
    .transaction(
      () =>
        db.prepare("DELETE FROM appointments WHERE day<?").run(cutoff).changes,
    )
    .immediate();
}

app.get("/api/health", (req, res) => {
  try {
    db.prepare("SELECT 1").get();
    res.json({ status: "ok" });
  } catch {
    res.status(503).json({ status: "unavailable" });
  }
});
app.get("/api/csrf", (req, res) => res.json({ token: csrfToken(req) }));
app.get("/api/config", (req, res) => res.json(publicConfig()));
app.get("/api/availability", (req, res) => {
  const { day } = req.query;
  if (!validDate(day))
    return res.status(400).json({ error: "Choose a valid date." });
  const duration = Number(setting("slot_duration_minutes")) || 60;
  const holiday = db.prepare("SELECT label FROM holidays WHERE day=?").get(day);
  if (holiday)
    return res.json({
      day,
      holiday: holiday.label || "Clinic closed",
      slots: [],
    });
  return res.json({ day, holiday: null, slots: generateSlots(day, duration) });
});

app.post("/api/appointments", requireCsrf, (req, res) => {
  const readiness = publicConfig();
  const b = req.body || {};
  const name = String(b.name || "").trim(),
    phone = String(b.phone || "").replace(/\s+/g, ""),
    email = String(b.email || "").trim(),
    service = String(b.service || ""),
    day = String(b.day || ""),
    start = String(b.start || ""),
    reason = String(b.reason || "").trim();
  const age = Number(b.age);
  if (name.length < 2 || name.length > 80)
    return res
      .status(400)
      .json({ error: "Enter your name (2–80 characters)." });
  if (!/^[6-9]\d{9}$/.test(phone))
    return res
      .status(400)
      .json({ error: "Enter a valid 10-digit Indian mobile number." });
  if (
    email &&
    (email.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
  )
    return res
      .status(400)
      .json({ error: "Enter a valid email address, or leave it blank." });
  if (!Number.isInteger(age) || age < 1 || age > 120)
    return res.status(400).json({ error: "Enter an age from 1 to 120." });
  if (!serviceList().includes(service))
    return res
      .status(400)
      .json({ error: "Choose a listed skin concern." });
  if (
    !validDate(day) ||
    day < istClock().day ||
    day > dateAfter(istClock().day, 90)
  )
    return res
      .status(400)
      .json({ error: "Choose a date within the next 90 days." });
  if (
    typeof b.consent !== "boolean" ||
    !b.consent ||
    typeof b.terms !== "boolean" ||
    !b.terms
  )
    return res
      .status(400)
      .json({ error: "Please accept the privacy and booking terms." });
  if (reason.length > 240)
    return res
      .status(400)
      .json({ error: "Keep the optional reason under 240 characters." });
  const duration = Number(setting("slot_duration_minutes")) || 60;
  const choices = generateSlots(day, duration);
  const slot = choices.find((x) => x.start === start && x.available);
  if (!slot || db.prepare("SELECT 1 FROM holidays WHERE day=?").get(day))
    return res.status(409).json({
      error: "That time is no longer available. Choose another slot.",
    });
  const reference = newReference(),
    accessCode = crypto.randomBytes(16).toString("base64url");
  try {
    const insert =
      db.prepare(`INSERT INTO appointments(reference,access_hash,patient_name,patient_name_index,phone,phone_index,email,age,service,day,start_time,end_time,reason,fee_paise,status)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
    db.transaction(() => {
      if (
        db
          .prepare(
            "SELECT 1 FROM appointments WHERE day=? AND status IN ('REQUEST_RECEIVED','CONFIRMED') AND start_time<? AND end_time>? LIMIT 1",
          )
          .get(day, slot.end, start)
      )
        throw Object.assign(new Error("That time was just booked."), {
          code: "SLOT_CONFLICT",
        });
      if (
        db
          .prepare(
            "SELECT 1 FROM appointments WHERE phone_index=? AND day=? AND service=? AND status IN ('REQUEST_RECEIVED','CONFIRMED') LIMIT 1",
          )
          .get(searchIndex(phone), day, service)
      )
        throw Object.assign(
          new Error(
            "An active request for this consultation already exists on that day.",
          ),
          { code: "DUPLICATE_REQUEST" },
        );
      insert.run(
        reference,
        hashAccess(accessCode),
        encryptField(name),
        searchIndex(name),
        encryptField(phone),
        searchIndex(phone),
        encryptField(email),
        encryptField(age),
        service,
        day,
        start,
        slot.end,
        encryptField(reason),
        Number(setting("consultation_fee_paise")) || 0,
        "CONFIRMED",
      );
      audit(
        reference,
        "patient",
        "CONFIRMED",
        "Patient booked an available slot online; booking confirmed automatically.",
      );
    }).immediate();
  } catch (e) {
    if (e.code === "DUPLICATE_REQUEST")
      return res.status(409).json({ error: e.message });
    if (e.code === "SQLITE_CONSTRAINT_UNIQUE" || e.code === "SLOT_CONFLICT")
      return res.status(409).json({
        error: "That time was just booked. Choose another available slot.",
      });
    throw e;
  }
  const appointment = db
    .prepare("SELECT * FROM appointments WHERE reference=?")
    .get(reference);
  return res.status(201).json({
    appointment: safeAppointment(appointment),
    accessCode,
    notifications:
      "No email or WhatsApp message was sent. Contact the clinic using the number shown on this site.",
  });
});

function safeAppointment(a) {
  return {
    reference: a.reference,
    name: decryptField(a.patient_name),
    phone: decryptField(a.phone),
    email: decryptField(a.email),
    age: Number(decryptField(a.age)),
    service: a.service,
    day: a.day,
    start: a.start_time,
    end: a.end_time,
    reason: decryptField(a.reason),
    status: a.status,
    adminNote: decryptField(a.admin_note),
    createdAt: a.created_at,
    updatedAt: a.updated_at,
  };
}
function decryptAppointment(a) {
  return {
    ...a,
    patient_name: decryptField(a.patient_name),
    phone: decryptField(a.phone),
    email: decryptField(a.email),
    age: Number(decryptField(a.age)),
    reason: decryptField(a.reason),
    admin_note: decryptField(a.admin_note),
  };
}
function findVerified(reference, code) {
  if (
    typeof reference !== "string" ||
    !/^RDC-[0-9]{6}-[A-F0-9]{16}$/.test(reference) ||
    typeof code !== "string" ||
    code.length < 20 ||
    code.length > 30
  )
    return null;
  const a = db
    .prepare("SELECT * FROM appointments WHERE reference=?")
    .get(reference);
  return a && sameHash(a.access_hash, hashAccess(code)) ? a : null;
}
app.post("/api/patient/lookup", requireCsrf, (req, res) => {
  const a = findVerified(
    String(req.body?.reference || "")
      .trim()
      .toUpperCase(),
    String(req.body?.accessCode || ""),
  );
  if (!a)
    return res.status(404).json({
      error:
        "We could not verify those details. Check the reference and access code.",
    });
  return res.json({ appointment: safeAppointment(a) });
});
app.post("/api/patient/document", requireCsrf, (req, res, next) => {
  const a = findVerified(
    String(req.body?.reference || "")
      .trim()
      .toUpperCase(),
    String(req.body?.accessCode || ""),
  );
  if (!a)
    return res
      .status(404)
      .json({ error: "We could not verify those details." });
  sendPdf(a, res, next);
});

function pdfBuffer(appointment) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: "A4",
      margin: 52,
      info: {
        Title: `Appointment ${appointment.reference}`,
        Author: "Ramkumar Dermo Clinic",
      },
    });
    const parts = [];
    doc.on("data", (c) => parts.push(c));
    doc.on("end", () => resolve(Buffer.concat(parts)));
    doc.on("error", reject);
    const status = {
      REQUEST_RECEIVED: {
        label: "REQUEST RECEIVED - WAITING FOR CLINIC APPROVAL",
        ink: "#855719",
        fill: "#fbf2df",
        message:
          "Your booking request is awaiting clinic approval. Please contact the clinic if you need help before it is reviewed.",
      },
      CONFIRMED: {
        label: "CONFIRMED - APPOINTMENT BOOKED",
        ink: "#246244",
        fill: "#e7f3eb",
        message:
          "Your appointment is confirmed. Keep this document for your records and call the clinic for enquiries or changes.",
      },
      REJECTED: {
        label: "NOT APPROVED",
        ink: "#9b4039",
        fill: "#f9e9e7",
        message:
          "This appointment was not approved. Call the clinic if you need assistance.",
      },
      CANCELLED: {
        label: "CANCELLED",
        ink: "#725d60",
        fill: "#f0ebec",
        message:
          "This appointment has been cancelled. Call the clinic if you need assistance.",
      },
    }[appointment.status] || {
      label: appointment.status,
      ink: "#425c6e",
      fill: "#edf3f5",
      message: "Check the current appointment status with the clinic.",
    };
    const clinicAddress = setting("clinic_address") ||
      "725B, First Floor, SR Complex, above South Indian Bank, Avinashi Road, Coimbatore - 641018";
    const appointmentDate = new Intl.DateTimeFormat("en-IN", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    }).format(new Date(`${appointment.day}T12:00:00Z`));
    const formatTime = (value) => {
      const [hour, minute] = value.split(":").map(Number);
      return new Intl.DateTimeFormat("en-IN", {
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
        timeZone: "UTC",
      }).format(new Date(Date.UTC(2020, 0, 1, hour, minute)));
    };

    // A simple botanical line illustration gives the document a clinic identity
    // without using an unrelated doctor's photo or an unlicensed clinic logo.
    doc.rect(0, 0, 595, 171).fill("#123f50");
    doc.circle(530, 80, 72).fill("#175964");
    doc.circle(530, 80, 53).lineWidth(1).strokeColor("#6d9c9b").stroke();
    doc
      .roundedRect(48, 31, 42, 42, 10)
      .fill("#d9eeea");
    doc
      .fillColor("#15565d")
      .font("Helvetica-Bold")
      .fontSize(14)
      .text("R+", 57, 44);
    doc
      .fillColor("#ffffff")
      .font("Helvetica-Bold")
      .fontSize(20)
      .text("RAMKUMAR DERMO CLINIC", 103, 34, { width: 370 });
    doc
      .fillColor("#c6e5e0")
      .font("Helvetica")
      .fontSize(9)
      .text("DERMATOLOGY APPOINTMENT RECORD", 103, 62);
    doc
      .fillColor("#ffffff")
      .font("Helvetica-Bold")
      .fontSize(8)
      .text("CLINIC ADDRESS", 48, 94);
    doc
      .fillColor("#f1f7f6")
      .font("Helvetica")
      .fontSize(9)
      .text(clinicAddress, 48, 108, { width: 430, lineGap: 2 });
    doc
      .fillColor("#d5e9e5")
      .font("Helvetica")
      .fontSize(9)
      .text(`Call ${setting("clinic_phone")} for enquiries or appointment changes`, 48, 146);

    // Decorative leaf shapes sit inside the right-hand circle.
    doc.save();
    doc.lineWidth(1.8).strokeColor("#cde8df").lineCap("round");
    doc.moveTo(518, 110).bezierCurveTo(518, 92, 540, 69, 542, 48).stroke();
    doc.moveTo(523, 92).bezierCurveTo(506, 91, 502, 78, 506, 69).bezierCurveTo(519, 70, 524, 79, 523, 92).stroke();
    doc.moveTo(535, 72).bezierCurveTo(535, 58, 547, 50, 557, 51).bezierCurveTo(557, 63, 549, 71, 535, 72).stroke();
    doc.restore();

    doc
      .fillColor("#173d50")
      .font("Helvetica-Bold")
      .fontSize(18)
      .text("Appointment confirmation", 48, 193);
    doc
      .fillColor("#667b87")
      .font("Helvetica")
      .fontSize(9)
      .text("Please check the details below and keep this record.", 48, 218);
    doc.roundedRect(48, 242, 499, 34, 5).fill(status.fill);
    doc
      .fillColor(status.ink)
      .font("Helvetica-Bold")
      .fontSize(9)
      .text(status.label, 61, 254, { width: 472 });

    doc
      .fillColor("#173d50")
      .font("Helvetica-Bold")
      .fontSize(10)
      .text("BOOKING REFERENCE", 48, 300);
    doc.roundedRect(48, 319, 499, 48, 5).fill("#f1f6f7");
    doc
      .fillColor("#18394a")
      .font("Helvetica-Bold")
      .fontSize(13)
      .text(appointment.reference, 63, 336);

    const patientY = 391;
    for (const [x, label, value] of [
      [48, "PATIENT", appointment.patient_name],
      [305, "MOBILE", appointment.phone],
    ]) {
      doc.fillColor("#6c7d86").font("Helvetica-Bold").fontSize(8).text(label, x, patientY);
      doc.fillColor("#243d49").font("Helvetica").fontSize(11).text(String(value), x, patientY + 16, { width: 225 });
    }

    doc.roundedRect(48, 438, 499, 91, 6).fill("#eaf4f3");
    doc.fillColor("#53757b").font("Helvetica-Bold").fontSize(8).text("APPOINTMENT DATE", 64, 455);
    doc.fillColor("#173d50").font("Helvetica-Bold").fontSize(13).text(appointmentDate, 64, 474, { width: 220 });
    doc.fillColor("#53757b").font("Helvetica-Bold").fontSize(8).text("APPOINTMENT TIME", 317, 455);
    doc.fillColor("#173d50").font("Helvetica-Bold").fontSize(13).text(`${formatTime(appointment.start_time)} - ${formatTime(appointment.end_time)} IST`, 317, 474, { width: 210 });
    doc.moveTo(297, 452).lineTo(297, 515).strokeColor("#ccdfdd").stroke();

    doc.fillColor("#6c7d86").font("Helvetica-Bold").fontSize(8).text("REASON FOR VISIT", 48, 554);
    doc.fillColor("#243d49").font("Helvetica-Bold").fontSize(11).text(appointment.service, 48, 571, { width: 499 });

    doc.moveTo(48, 609).lineTo(547, 609).strokeColor("#d9e3e5").stroke();
    doc.fillColor("#173d50").font("Helvetica-Bold").fontSize(10).text("What to bring", 48, 628);
    doc.fillColor("#586e79").font("Helvetica").fontSize(9).text(
      "Bring this appointment record and a note of your skin concern. You may also bring a list of skin products or medicines you currently use.",
      48,
      647,
      { width: 499, lineGap: 3 },
    );
    doc.roundedRect(48, 697, 499, 43, 5).fill("#f2f6f7");
    doc.fillColor(status.ink).font("Helvetica-Bold").fontSize(9).text(status.label, 61, 706, { width: 470 });
    doc.fillColor("#5c707a").font("Helvetica").fontSize(8).text(status.message, 61, 721, { width: 470 });
    doc
      .fillColor("#84939a")
      .font("Helvetica")
      .fontSize(7)
      .text("Appointment status shown is current at the time this record was generated. Email and WhatsApp notifications are not configured.", 48, 773, { width: 499, align: "center" });
    doc.end();
  });
}
function sendPdf(a, res, next) {
  pdfBuffer(decryptAppointment(a))
    .then((buf) => {
      res.set({
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${a.reference}-appointment.pdf"`,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      res.send(buf);
    })
    .catch(next);
}

app.post("/api/admin/login", requireCsrf, (req, res) => {
  const email = String(req.body?.email || "")
      .trim()
      .toLowerCase(),
    password = String(req.body?.password || "");
  const admin = db.prepare("SELECT * FROM admins WHERE email=?").get(email);
  const valid = verifyPassword(
    password,
    admin?.password_hash || DUMMY_ADMIN_HASH,
  );
  if (!admin || !valid)
    return res.status(401).json({ error: "Email or password is incorrect." });
  req.session.regenerate((err) => {
    if (err)
      return res
        .status(500)
        .json({ error: "Unable to start a secure session." });
    req.session.adminId = admin.id;
    req.session.adminEmail = admin.email;
    req.session.csrf = crypto.randomBytes(32).toString("base64url");
    db.prepare(
      "UPDATE admins SET last_login_at=datetime('now') WHERE id=?",
    ).run(admin.id);
    req.session.save((e) =>
      e
        ? res.status(500).json({ error: "Unable to save your session." })
        : res.json({ email: admin.email, csrf: req.session.csrf }),
    );
  });
});
app.get("/api/admin/me", (req, res) =>
  req.session.adminId
    ? res.json({ email: req.session.adminEmail })
    : res.status(401).json({ error: "Not signed in." }),
);
app.post("/api/admin/logout", requireAdmin, requireCsrf, (req, res) =>
  req.session.destroy(() => {
    res.clearCookie("rdc.sid", { path: "/" });
    res.json({ ok: true });
  }),
);
app.get("/api/admin/appointments", requireAdmin, (req, res) => {
  const status = String(req.query.status || ""),
    term = String(req.query.q || "")
      .trim()
      .slice(0, 100),
    day = String(req.query.day || "");
  let sql = "SELECT * FROM appointments WHERE 1=1",
    args = [];
  if (
    ["REQUEST_RECEIVED", "CONFIRMED", "REJECTED", "CANCELLED"].includes(status)
  ) {
    sql += " AND status=?";
    args.push(status);
  }
  if (validDate(day)) {
    sql += " AND day=?";
    args.push(day);
  }
  if (term) {
    sql += " AND (patient_name_index=? OR phone_index=? OR reference LIKE ?)";
    const q = `%${term}%`,
      idx = searchIndex(term);
    args.push(idx, idx, q);
  }
  sql += " ORDER BY day DESC,start_time DESC LIMIT 300";
  res.json({
    appointments: db
      .prepare(sql)
      .all(...args)
      .map(safeAppointment),
    stats: db
      .prepare("SELECT status,COUNT(*) count FROM appointments GROUP BY status")
      .all(),
  });
});
app.get("/api/admin/appointments/:ref", requireAdmin, (req, res) => {
  const a = db
    .prepare("SELECT * FROM appointments WHERE reference=?")
    .get(req.params.ref);
  if (!a) return res.status(404).json({ error: "Appointment not found." });
  res.json({
    appointment: safeAppointment(a),
    events: db
      .prepare(
        "SELECT actor,action,details,created_at createdAt FROM appointment_events WHERE reference=? ORDER BY id DESC",
      )
      .all(a.reference)
      .map((e) => ({ ...e, details: decryptField(e.details) })),
  });
});
app.get(
  "/api/admin/appointments/:ref/document",
  requireAdmin,
  (req, res, next) => {
    const a = db
      .prepare("SELECT * FROM appointments WHERE reference=?")
      .get(req.params.ref);
    if (!a) return res.status(404).json({ error: "Appointment not found." });
    sendPdf(a, res, next);
  },
);
app.delete(
  "/api/admin/appointments/:ref",
  requireAdmin,
  requireCsrf,
  (req, res) => {
    const a = db
      .prepare("SELECT reference FROM appointments WHERE reference=?")
      .get(req.params.ref);
    if (!a) return res.status(404).json({ error: "Appointment not found." });
    db.prepare("DELETE FROM appointments WHERE reference=?").run(a.reference);
    res.json({ ok: true });
  },
);
app.post(
  "/api/admin/appointments/:ref/status",
  requireAdmin,
  requireCsrf,
  (req, res) => {
    const { status, note = "" } = req.body || {};
    const allowed = ["CONFIRMED", "REJECTED", "CANCELLED"];
    if (!allowed.includes(status) || String(note).length > 300)
      return res.status(400).json({ error: "Invalid status or note." });
    const a = db
      .prepare("SELECT * FROM appointments WHERE reference=?")
      .get(req.params.ref);
    if (!a) return res.status(404).json({ error: "Appointment not found." });
    const transitions = {
      REQUEST_RECEIVED: ["CONFIRMED", "REJECTED", "CANCELLED"],
      CONFIRMED: ["CANCELLED"],
    };
    if (!transitions[a.status]?.includes(status))
      return res.status(409).json({
        error: `Cannot change ${a.status} to ${status}. Use reschedule to reopen a request.`,
      });
    try {
      db.transaction(() => {
        db.prepare(
          "UPDATE appointments SET status=?,admin_note=?,updated_at=datetime('now') WHERE reference=?",
        ).run(status, encryptField(note), a.reference);
        audit(a.reference, req.session.adminEmail, status, String(note));
      })();
    } catch (e) {
      if (e.code === "SQLITE_CONSTRAINT_UNIQUE")
        return res.status(409).json({
          error:
            "This slot is already in use. Reassign the appointment to another available time first.",
        });
      throw e;
    }
    res.json({
      appointment: safeAppointment(
        db
          .prepare("SELECT * FROM appointments WHERE reference=?")
          .get(a.reference),
      ),
    });
  },
);
app.post(
  "/api/admin/appointments/:ref/reschedule",
  requireAdmin,
  requireCsrf,
  (req, res) => {
    const { day, start } = req.body || {};
    const a = db
      .prepare("SELECT * FROM appointments WHERE reference=?")
      .get(req.params.ref);
    if (!a) return res.status(404).json({ error: "Appointment not found." });
    if (!["REQUEST_RECEIVED", "CONFIRMED"].includes(a.status))
      return res
        .status(409)
        .json({ error: "Only an active appointment can be rescheduled." });
    if (!validDate(day) || day < istClock().day)
      return res.status(400).json({ error: "Choose a future date." });
    const slot = generateSlots(
      day,
      Number(setting("slot_duration_minutes")) || 60,
    ).find((x) => x.start === start && x.available);
    if (!slot || db.prepare("SELECT 1 FROM holidays WHERE day=?").get(day))
      return res.status(409).json({ error: "That time is unavailable." });
    try {
      db.transaction(() => {
        if (
          db
            .prepare(
              "SELECT 1 FROM appointments WHERE reference<>? AND day=? AND status IN ('REQUEST_RECEIVED','CONFIRMED') AND start_time<? AND end_time>? LIMIT 1",
            )
            .get(a.reference, day, slot.end, start)
        )
          throw Object.assign(new Error("That time was just booked."), {
            code: "SLOT_CONFLICT",
          });
        const nextStatus =
          a.status === "CONFIRMED" ? "CONFIRMED" : "REQUEST_RECEIVED";
        db.prepare(
          "UPDATE appointments SET day=?,start_time=?,end_time=?,status=?,updated_at=datetime('now') WHERE reference=?",
        ).run(day, start, slot.end, nextStatus, a.reference);
        audit(
          a.reference,
          req.session.adminEmail,
          "RESCHEDULED",
          `${a.day} ${a.start_time} to ${day} ${start}; patient must be notified by staff.`,
        );
      }).immediate();
    } catch (e) {
      if (e.code === "SQLITE_CONSTRAINT_UNIQUE" || e.code === "SLOT_CONFLICT")
        return res.status(409).json({ error: "That time was just booked." });
      throw e;
    }
    res.json({
      appointment: safeAppointment(
        db
          .prepare("SELECT * FROM appointments WHERE reference=?")
          .get(a.reference),
      ),
      notification:
        "No message was sent. Staff must contact the patient directly.",
    });
  },
);
app.get("/api/admin/settings", requireAdmin, (req, res) =>
  res.json({
    settings: settingsObject(),
    holidays: db.prepare("SELECT day,label FROM holidays ORDER BY day").all(),
  }),
);
app.get("/api/admin/blocked-slots", requireAdmin, (req, res) =>
  res.json({
    blocked: db
      .prepare(
        "SELECT day,start_time start,end_time end,reason FROM blocked_slots ORDER BY day,start_time",
      )
      .all(),
  }),
);
app.put("/api/admin/settings", requireAdmin, requireCsrf, (req, res) => {
  const b = req.body || {};
  const phone = String(b.phone || "").replace(/\s+/g, ""),
    wa = String(b.whatsapp || "").replace(/\s+/g, ""),
    fee = 0,
    duration = Number(b.duration);
  if (!/^\d{10,15}$/.test(phone) || !/^\d{10,15}$/.test(wa))
    return res
      .status(400)
      .json({ error: "Enter valid phone numbers (10–15 digits)." });
  if (!Number.isInteger(fee) || fee < 0 || fee > 100000000)
    return res
      .status(400)
      .json({ error: "Enter a valid fee amount in paise." });
  if (!Number.isInteger(duration) || duration < 15 || duration > 240)
    return res
      .status(400)
      .json({ error: "Slot duration must be 15 to 240 minutes." });
  const schedule = {};
  for (let d = 0; d < 7; d++) {
    const x = b.schedule?.[d];
    if (!x || x.open === "" || x.close === "") continue;
    if (
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(x.open) ||
      !/^([01]\d|2[0-3]):[0-5]\d$/.test(x.close) ||
      toMinutes(x.open) >= toMinutes(x.close) ||
      toMinutes(x.open) % 15 ||
      toMinutes(x.close) % 15
    )
      return res.status(400).json({
        error:
          "Set valid 15-minute increment opening and closing times, or leave a day closed.",
      });
    schedule[d] = { open: x.open, close: x.close };
  }
  const active = db
    .prepare(
      "SELECT day,start_time,end_time FROM appointments WHERE status IN ('REQUEST_RECEIVED','CONFIRMED') AND day>=?",
    )
    .all(istClock().day);
  for (const a of active) {
    const plan = schedule[new Date(`${a.day}T00:00:00Z`).getUTCDay()];
    if (!plan || a.start_time < plan.open || a.end_time > plan.close)
      return res.status(409).json({
        error: `Existing active appointment on ${a.day} falls outside those hours. Reschedule or resolve it first.`,
      });
  }
  const addr = String(b.address || "")
      .trim()
      .slice(0, 240),
    note = String(b.locationNote || "")
      .trim()
      .slice(0, 240);
  const latitude = String(b.latitude ?? setting("location_latitude") ?? "").trim();
  const longitude = String(b.longitude ?? setting("location_longitude") ?? "").trim();
  if ((latitude && !Number.isFinite(Number(latitude))) || (longitude && !Number.isFinite(Number(longitude))) || Boolean(latitude) !== Boolean(longitude) || (latitude && (Math.abs(Number(latitude)) > 90 || Math.abs(Number(longitude)) > 180)))
    return res.status(400).json({ error: "Enter a valid latitude and longitude together, or leave both blank." });
  const privacyNotice = String(b.privacyNotice || "").trim(),
    retentionDays = Number(b.retentionDays);
  if (privacyNotice.length > 5000)
    return res
      .status(400)
      .json({ error: "Privacy notice must be 5,000 characters or fewer." });
  if (
    !Number.isInteger(retentionDays) ||
    (retentionDays !== 0 && (retentionDays < 30 || retentionDays > 3650))
  )
    return res.status(400).json({
      error: "Retention must be disabled (0) or set to 30–3,650 days.",
    });
  const doctor = String(b.doctorName || setting("doctor_name")).trim(),
    experience = Number(
      b.experienceYears ?? setting("doctor_experience_years"),
    ),
    qualifications = String(
      b.qualifications || setting("doctor_qualifications"),
    ).trim();
  if (
    doctor.length < 3 ||
    doctor.length > 100 ||
    !Number.isInteger(experience) ||
    experience < 0 ||
    experience > 70 ||
    qualifications.length < 5 ||
    qualifications.length > 300
  )
    return res.status(400).json({
      error:
        "Check the doctor profile fields. Do not add unverified credentials.",
    });
  const serviceInput = Array.isArray(b.services)
    ? [...new Set(b.services.map((x) => String(x).trim()).filter(Boolean))]
    : serviceList();
  if (!serviceInput.length || serviceInput.length > 30 || serviceInput.some((x) => x.length < 2 || x.length > 80))
    return res.status(400).json({ error: "Add 1 to 30 consultation reasons, each 2 to 80 characters long." });
  db.transaction(() => {
    const up = db.prepare(
      "INSERT INTO settings(key,value,updated_at) VALUES(?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=datetime('now')",
    );
    for (const [k, v] of Object.entries({
      clinic_phone: phone,
      whatsapp_phone: wa,
      doctor_name: doctor,
      doctor_experience_years: String(experience),
      doctor_qualifications: qualifications,
      privacy_notice: privacyNotice,
      record_retention_days: String(retentionDays),
      consultation_fee_paise: String(fee),
      slot_duration_minutes: String(duration),
      clinic_address: addr,
      location_note: note,
      location_status: addr ? "verified" : "pending",
      location_latitude: latitude,
      location_longitude: longitude,
      schedule_json: JSON.stringify(schedule),
      services_json: JSON.stringify(serviceInput),
    }))
      up.run(k, v);
  })();
  res.json({ settings: settingsObject() });
});
app.post("/api/admin/holidays", requireAdmin, requireCsrf, (req, res) => {
  const day = String(req.body?.day || ""),
    label = String(req.body?.label || "")
      .trim()
      .slice(0, 80);
  if (!validDate(day))
    return res.status(400).json({ error: "Choose a valid date." });
  if (
    db
      .prepare(
        "SELECT 1 FROM appointments WHERE day=? AND status IN ('REQUEST_RECEIVED','CONFIRMED') LIMIT 1",
      )
      .get(day)
  )
    return res.status(409).json({
      error:
        "Resolve or reschedule active appointments on this date before adding a holiday.",
    });
  db.prepare(
    "INSERT INTO holidays(day,label) VALUES(?,?) ON CONFLICT(day) DO UPDATE SET label=excluded.label",
  ).run(day, label);
  res.json({
    holidays: db.prepare("SELECT day,label FROM holidays ORDER BY day").all(),
  });
});
app.delete(
  "/api/admin/holidays/:day",
  requireAdmin,
  requireCsrf,
  (req, res) => {
    if (!validDate(req.params.day))
      return res.status(400).json({ error: "Invalid date." });
    db.prepare("DELETE FROM holidays WHERE day=?").run(req.params.day);
    res.json({ ok: true });
  },
);
app.post("/api/admin/blocked-slots", requireAdmin, requireCsrf, (req, res) => {
  const day = String(req.body?.day || ""),
    start = String(req.body?.start || ""),
    reason = String(req.body?.reason || "").slice(0, 100);
  if (!validDate(day) || !/^\d\d:\d\d$/.test(start))
    return res.status(400).json({ error: "Choose a valid date and time." });
  const slot = generateSlots(
    day,
    Number(setting("slot_duration_minutes")) || 60,
  ).find((s) => s.start === start);
  if (!slot)
    return res
      .status(400)
      .json({ error: "That time is outside the configured schedule." });
  if (
    db
      .prepare(
        "SELECT 1 FROM appointments WHERE day=? AND status IN ('REQUEST_RECEIVED','CONFIRMED') AND start_time<? AND end_time>? LIMIT 1",
      )
      .get(day, slot.end, slot.start)
  )
    return res
      .status(409)
      .json({ error: "An active appointment overlaps this slot." });
  db.prepare(
    "INSERT OR REPLACE INTO blocked_slots(day,start_time,end_time,reason) VALUES(?,?,?,?)",
  ).run(day, start, slot.end, reason);
  res.json({ ok: true });
});
app.delete(
  "/api/admin/blocked-slots",
  requireAdmin,
  requireCsrf,
  (req, res) => {
    const day = String(req.body?.day || ""),
      start = String(req.body?.start || "");
    db.prepare("DELETE FROM blocked_slots WHERE day=? AND start_time=?").run(
      day,
      start,
    );
    res.json({ ok: true });
  },
);

app.use(
  express.static(path.join(__dirname, "public"), {
    index: "index.html",
    etag: true,
    maxAge: process.env.NODE_ENV === "production" ? "1h" : 0,
  }),
);
app.get("/admin", (req, res) =>
  res.sendFile(path.join(__dirname, "public", "admin.html")),
);
app.get("/manage", (req, res) =>
  res.sendFile(path.join(__dirname, "public", "manage.html")),
);
app.use((req, res) =>
  req.path.startsWith("/api/")
    ? res.status(404).json({ error: "Not found." })
    : res.status(404).sendFile(path.join(__dirname, "public", "index.html")),
);
app.use((err, req, res, next) => {
  console.error(
    new Date().toISOString(),
    req.method,
    req.path,
    err.stack || err,
  );
  if (res.headersSent) return next(err);
  res.status(500).json({ error: "Something went wrong. Please try again." });
});

function verifyPassword(password, stored) {
  if (typeof password !== "string" || password.length > 200) return false;
  const [saltHex, hashHex] = stored.split(":");
  if (!saltHex || !hashHex) return false;
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, "hex"), 64);
  return sameHash(actual.toString("hex"), hashHex);
}
module.exports = {
  app,
  db,
  generateSlots,
  publicConfig,
  purgeExpiredAppointments,
};
if (require.main === module) {
  try {
    const removed = purgeExpiredAppointments();
    if (removed)
      console.log(
        `Removed ${removed} expired appointment records according to the clinic retention setting.`,
      );
  } catch (e) {
    console.error("Appointment retention cleanup failed:", e.message);
  }
  const cleanup = setInterval(
    () => {
      try {
        const removed = purgeExpiredAppointments();
        if (removed)
          console.log(
            `Removed ${removed} expired appointment records according to the clinic retention setting.`,
          );
      } catch (e) {
        console.error("Appointment retention cleanup failed:", e.message);
      }
    },
    24 * 60 * 60 * 1000,
  );
  cleanup.unref();
  const server = app.listen(PORT, HOST, () =>
    console.log(`Ramkumar Dermo Clinic listening on http://${HOST}:${PORT}`),
  );
  const stop = () =>
    server.close(() => {
      db.close();
      process.exit(0);
    });
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
}
