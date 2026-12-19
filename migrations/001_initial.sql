CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT
);
CREATE TABLE IF NOT EXISTS sessions (
  sid TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions(expires_at);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS holidays (
  day TEXT PRIMARY KEY,
  label TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS blocked_slots (
  day TEXT NOT NULL,
  start_time TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(day, start_time)
);
CREATE TABLE IF NOT EXISTS appointments (
  reference TEXT PRIMARY KEY,
  access_hash TEXT NOT NULL,
  patient_name TEXT NOT NULL,
  patient_name_index TEXT NOT NULL,
  phone TEXT NOT NULL,
  phone_index TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  age INTEGER NOT NULL,
  service TEXT NOT NULL,
  day TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  fee_paise INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'REQUEST_RECEIVED' CHECK(status IN ('REQUEST_RECEIVED','CONFIRMED','REJECTED','CANCELLED')),
  admin_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE UNIQUE INDEX IF NOT EXISTS appointments_active_slot_idx
  ON appointments(day, start_time) WHERE status IN ('REQUEST_RECEIVED','CONFIRMED');
CREATE INDEX IF NOT EXISTS appointments_day_idx ON appointments(day, start_time);
CREATE INDEX IF NOT EXISTS appointments_status_idx ON appointments(status);
CREATE INDEX IF NOT EXISTS appointments_patient_name_index ON appointments(patient_name_index);
CREATE INDEX IF NOT EXISTS appointments_phone_index ON appointments(phone_index);
CREATE TABLE IF NOT EXISTS appointment_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reference TEXT NOT NULL REFERENCES appointments(reference) ON DELETE CASCADE,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
