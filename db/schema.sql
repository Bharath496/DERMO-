CREATE TABLE IF NOT EXISTS "session" (
  sid varchar NOT NULL,
  sess json NOT NULL,
  expire timestamp(6) NOT NULL,
  CONSTRAINT session_pkey PRIMARY KEY (sid)
);
CREATE INDEX IF NOT EXISTS "IDX_session_expire" ON "session"(expire);
CREATE TABLE IF NOT EXISTS schema_migrations (
  version integer PRIMARY KEY,
  applied_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS admins (
  id bigserial PRIMARY KEY,
  email text NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz
);
CREATE TABLE IF NOT EXISTS settings (
  key text PRIMARY KEY,
  value text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS holidays (
  day date PRIMARY KEY,
  label varchar(80) NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS blocked_slots (
  day date NOT NULL,
  start_time char(5) NOT NULL,
  end_time char(5) NOT NULL,
  reason varchar(100) NOT NULL DEFAULT '',
  PRIMARY KEY(day, start_time),
  CHECK (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  CHECK (end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  CHECK (end_time > start_time)
);
CREATE TABLE IF NOT EXISTS appointments (
  reference varchar(40) PRIMARY KEY,
  access_hash char(64) NOT NULL,
  patient_name text NOT NULL,
  patient_name_index char(64) NOT NULL,
  phone text NOT NULL,
  phone_index char(64) NOT NULL,
  email text NOT NULL DEFAULT '',
  age text NOT NULL,
  service text NOT NULL,
  service_index char(64) NOT NULL,
  day date NOT NULL,
  start_time char(5) NOT NULL,
  end_time char(5) NOT NULL,
  reason text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'CONFIRMED'
    CHECK(status IN ('REQUEST_RECEIVED','CONFIRMED','REJECTED','CANCELLED')),
  admin_note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  CHECK (end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  CHECK (end_time > start_time)
);
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS privacy_notice_hash char(64) NOT NULL DEFAULT '';
ALTER TABLE appointments ADD COLUMN IF NOT EXISTS privacy_consent_at timestamptz;
CREATE UNIQUE INDEX IF NOT EXISTS appointments_active_slot_idx
  ON appointments(day, start_time)
  WHERE status IN ('REQUEST_RECEIVED','CONFIRMED');
CREATE INDEX IF NOT EXISTS appointments_day_idx ON appointments(day, start_time);
CREATE INDEX IF NOT EXISTS appointments_status_idx ON appointments(status);
CREATE INDEX IF NOT EXISTS appointments_name_index_idx ON appointments(patient_name_index);
CREATE INDEX IF NOT EXISTS appointments_phone_index_idx ON appointments(phone_index);
CREATE INDEX IF NOT EXISTS appointments_service_index_idx ON appointments(service_index);
CREATE TABLE IF NOT EXISTS api_rate_limits (
  key_hash char(64) NOT NULL,
  bucket_start timestamptz NOT NULL,
  hits integer NOT NULL DEFAULT 0,
  PRIMARY KEY(key_hash, bucket_start)
);
CREATE INDEX IF NOT EXISTS api_rate_limits_bucket_idx ON api_rate_limits(bucket_start);
CREATE TABLE IF NOT EXISTS appointment_events (
  id bigserial PRIMARY KEY,
  reference varchar(40) NOT NULL REFERENCES appointments(reference) ON DELETE CASCADE,
  actor varchar(160) NOT NULL,
  action varchar(40) NOT NULL,
  details text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO schema_migrations(version) VALUES (1), (2) ON CONFLICT(version) DO NOTHING;
