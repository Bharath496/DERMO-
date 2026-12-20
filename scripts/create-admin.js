"use strict";
const crypto = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { Pool } = require("pg");
require("dotenv").config();
const email = String(process.argv[2] || "").trim().toLowerCase();
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
  console.error("Usage: npm run admin:create -- staff@example.com");
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error("Set DATABASE_URL before creating a clinic administrator.");
  process.exit(1);
}
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
function readPassword() {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY || !process.stdin.setRawMode) return reject(new Error("Run this command in an interactive terminal."));
    process.stdout.write("Choose a unique admin password (12+ characters): ");
    process.stdin.setEncoding("utf8");
    process.stdin.setRawMode(true);
    process.stdin.resume();
    let value = "";
    const onData = key => {
      if (key === "\u0003") { process.stdin.setRawMode(false); process.stdin.pause(); process.exit(130); }
      if (key === "\r" || key === "\n") { process.stdin.removeListener("data", onData); process.stdin.setRawMode(false); process.stdin.pause(); process.stdout.write("\n"); resolve(value); return; }
      if (key === "\u007f" || key === "\b") { value = value.slice(0, -1); return; }
      if (key.length === 1 && key >= " ") value += key;
    };
    process.stdin.on("data", onData);
  });
}
(async () => {
  try {
    await pool.query(fs.readFileSync(path.join(__dirname, "..", "db", "schema.sql"), "utf8"));
    const password = await readPassword();
    if (password.length < 12 || password.length > 200) throw new Error("Use a password between 12 and 200 characters.");
    const salt = crypto.randomBytes(16);
    const hash = crypto.scryptSync(password, salt, 64).toString("hex");
    await pool.query("INSERT INTO admins(email,password_hash) VALUES($1,$2)", [email, salt.toString("hex") + ":" + hash]);
    process.stdout.write("Clinic administrator created. The password is not stored in plain text.\n");
  } catch (error) {
    console.error(error.code === "23505" ? "That email already has an administrator account." : error.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();
