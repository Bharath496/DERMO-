"use strict";
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { chromium } = require("playwright");

const dbFile = path.join(
  os.tmpdir(),
  `rdc-ui-${process.pid}-${Date.now()}.sqlite`,
);
process.env.DATABASE_FILE = dbFile;
process.env.SESSION_SECRET = "ui-test-session-secret-long-enough-for-testing";
const { app, db } = require("../server");
let server, browser, base;

before(async () => {
  const salt = crypto.randomBytes(16),
    hash = crypto.scryptSync("ui-test-password-1234", salt, 64).toString("hex");
  db.prepare("INSERT INTO admins(email,password_hash) VALUES(?,?)").run(
    "staff@test.local",
    `${salt.toString("hex")}:${hash}`,
  );
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "msedge",
    headless: true,
  });
});
after(async () => {
  if (browser) await browser.close();
  if (server) await new Promise((resolve) => server.close(resolve));
  db.close();
  for (const suffix of ["", "-shm", "-wal"])
    try {
      fs.rmSync(dbFile + suffix, { force: true });
    } catch {}
  try {
    fs.rmSync(path.join(path.dirname(dbFile), "dev-secrets.json"), {
      force: true,
    });
  } catch {}
});

test("responsive public booking, automatic confirmation, downloadable document and patient lookup", async () => {
  const page = await browser.newPage({
    viewport: { width: 1280, height: 900 },
    acceptDownloads: true,
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base, { waitUntil: "networkidle" });
  assert.equal(
    await page.title(),
    "Ramkumar Dermo Clinic | Dermatology, Coimbatore",
  );
  assert.equal(
    await page.locator("#location-status").count(),
    0,
    "map status is shown in the map caption",
  );
  assert.equal(
    await page.locator(".booking-card").isVisible(),
    true,
    "online booking opens without clinic setup details",
  );
  await page.getByRole("radio", { name: "Heat rash / skin allergy" }).waitFor();
  assert.equal(
    await page.getByRole("radio", { name: "Heat rash / skin allergy" }).count() > 0,
    true,
  );
  assert.match(await page.locator("#location-copy").innerText(), /pinned map location/i);
  assert.match(await page.locator("#location-address").innerText(), /725B, First Floor, SR Complex/);
  assert.match(await page.locator("#map-link").getAttribute("href"), /destination=11\.008962631225586%2C76\.97992706298828/);
  assert.equal(
    await page
      .locator("body")
      .innerText()
      .then((x) => /consultation fee|no charge|\u20b90/i.test(x)),
    false,
    "fee details stay hidden",
  );
  await page.getByRole("radio", { name: "Heat rash / skin allergy" }).check();
  await page.getByRole("button", { name: /Choose a date/ }).click();
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + 2);
  const day = date.toISOString().slice(0, 10);
  await page.locator("#booking-date").fill(day);
  await page.waitForFunction(
    () => document.querySelectorAll(".slot-button:not(:disabled)").length > 0,
  );
  await page.locator(".slot-button:not(:disabled)").first().click();
  await page.getByRole("button", { name: /Continue/ }).click();
  await page.locator("#patient-name").fill("Browser Test Patient");
  await page.locator("#patient-phone").fill("9876543210");
  await page.locator("#patient-email").fill("browser@example.test");
  await page.locator("#patient-age").fill("31");
  await page.locator("#privacy-consent").check();
  await page.locator("#terms-consent").check();
  await page.getByRole("button", { name: /Review booking/ }).click();
  await page.getByRole("button", { name: /Confirm and book/ }).click();
  await page
    .locator(".success-status")
    .getByText("CONFIRMED — YOUR APPOINTMENT IS BOOKED.", { exact: false })
    .waitFor();
  const reference = await page
    .locator(".review-detail")
    .filter({ hasText: "Reference" })
    .locator("b")
    .innerText();
  const accessCode = await page.locator(".access-code-box code").innerText();
  const downloadWait = page.waitForEvent("download");
  await page
    .getByRole("button", { name: /Download appointment document/ })
    .click();
  const download = await downloadWait;
  assert.match(
    download.suggestedFilename(),
    /^RDC-\d{6}-[A-F0-9]{16}-appointment\.pdf$/,
  );
  assert.equal(
    fs
      .readFileSync(await download.path())
      .subarray(0, 4)
      .toString(),
    "%PDF",
  );
  assert.equal(
    fs
      .readFileSync(await download.path())
      .toString("latin1")
      .includes("Fee"),
    false,
    "appointment PDF omits fee information",
  );
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    true,
    "desktop layout should not overflow horizontally",
  );

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Open navigation" }).click();
  assert.equal(
    await page.locator(".main-nav").getAttribute("class"),
    "main-nav open",
  );
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
    true,
    "mobile layout should not overflow horizontally",
  );

  await page.goto(`${base}/admin`, { waitUntil: "networkidle" });
  await page.locator("#login-email").fill("staff@test.local");
  await page.locator("#login-password").fill("ui-test-password-1234");
  await page.getByRole("button", { name: /Sign in/ }).click();
  await page.getByText("Browser Test Patient").waitFor();
  const card = page.locator(".appointment-card").filter({ hasText: reference });
  await card.locator(".status-pill.confirmed").waitFor();
  await card.getByRole("button", { name: "Details" }).click();
  await card.locator(".appointment-detail").waitFor();

  await page.goto(`${base}/manage`, { waitUntil: "networkidle" });
  await page.locator("#reference").fill(reference);
  await page.locator("#access-code").fill(accessCode);
  await page.getByRole("button", { name: /Look up appointment/ }).click();
  await page
    .locator("#lookup-result tr:first-child td:last-child")
    .getByText("Confirmed", { exact: true })
    .waitFor();
  assert.deepEqual(
    errors,
    [],
    "browser pages should not raise JavaScript exceptions",
  );
  await page.close();
});
