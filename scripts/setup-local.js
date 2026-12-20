"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const envPath = path.join(root, ".env");

if (fs.existsSync(envPath)) {
  console.error(".env already exists. Refusing to overwrite secrets or database settings.");
  console.error("If you want a fresh local setup, back up your current .env first.");
  process.exit(1);
}

const user = "dermo_local";
const database = "dermo_local";
const password = crypto.randomBytes(24).toString("base64url");
const lines = [
  "# Generated for local development. Never commit or share this file.",
  "NODE_ENV=development",
  "PORT=3000",
  "HOST=127.0.0.1",
  `POSTGRES_USER=${user}`,
  `POSTGRES_PASSWORD=${password}`,
  `POSTGRES_DB=${database}`,
  `DATABASE_URL=postgresql://${user}:${password}@127.0.0.1:5432/${database}`,
  `SESSION_SECRET=${crypto.randomBytes(48).toString("base64url")}`,
  `DATA_ENCRYPTION_KEY=${crypto.randomBytes(32).toString("base64")}`,
  `CRON_SECRET=${crypto.randomBytes(32).toString("base64url")}`,
  "DB_POOL_MAX=5",
  ""
];

try {
  fs.writeFileSync(envPath, lines.join("\n"), { flag: "wx", mode: 0o600 });
  console.log("Created .env with fresh local-only secrets.");
  console.log("Next: docker compose up -d db");
  console.log("Then: npm run admin:create -- admin@local.test");
  console.log("Finally: npm run dev");
} catch (error) {
  console.error("Could not create .env:", error.message);
  process.exit(1);
}
