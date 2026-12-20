"use strict";
const $ = (s) => document.querySelector(s),
  $$ = (s) => [...document.querySelectorAll(s)];
let csrf = "",
  adminEmail = "",
  settings = {},
  holidays = [],
  blocked = [];
const esc = (s) =>
  String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const dayNames = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
async function getCsrf() {
  csrf = (await (await fetch("/api/csrf")).json()).token;
}
async function api(url, opts = {}) {
  const h = { "Content-Type": "application/json", ...(opts.headers || {}) };
  if (opts.method && opts.method !== "GET") {
    if (!csrf) await getCsrf();
    h["x-csrf-token"] = csrf;
  }
  const r = await fetch(url, { ...opts, headers: h });
  let d = {};
  try {
    d = await r.json();
  } catch {}
  if (!r.ok) throw new Error(d.error || "Request failed.");
  return d;
}
function message(text, error = false) {
  const m = $("#admin-message");
  m.textContent = text;
  m.hidden = false;
  m.classList.toggle("error", error);
  window.scrollTo({ top: 0, behavior: "smooth" });
  setTimeout(() => (m.hidden = true), 7000);
}
function localToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}
function fmtTime(t) {
  const [h, m] = t.split(":").map(Number);
  return new Intl.DateTimeFormat("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "UTC",
  }).format(new Date(Date.UTC(2020, 0, 1, h, m)));
}
function statusText(s) {
  return (
    {
      REQUEST_RECEIVED: "REQUEST RECEIVED",
      CONFIRMED: "CONFIRMED",
      REJECTED: "REJECTED",
      CANCELLED: "CANCELLED",
    }[s] || s
  );
}
async function login(event) {
  event.preventDefault();
  $("#login-error").hidden = true;
  try {
    const d = await api("/api/admin/login", {
      method: "POST",
      body: JSON.stringify({
        email: $("#login-email").value,
        password: $("#login-password").value,
      }),
    });
    adminEmail = d.email;
    csrf = d.csrf;
    $("#login-password").value = "";
    showDashboard();
  } catch (e) {
    $("#login-error").textContent = e.message;
    $("#login-error").hidden = false;
    $("#login-error").focus();
  }
}
function showDashboard() {
  $("#login-panel").hidden = true;
  $("#dashboard").hidden = false;
  $("#admin-identity").textContent = `Signed in as ${adminEmail}`;
  loadAll();
}
async function checkSession() {
  try {
    await getCsrf();
    const d = await api("/api/admin/me");
    adminEmail = d.email;
    showDashboard();
  } catch {
    $("#login-panel").hidden = false;
  }
}
async function logout() {
  try {
    await api("/api/admin/logout", { method: "POST", body: "{}" });
  } catch {}
  csrf = "";
  adminEmail = "";
  $("#dashboard").hidden = true;
  $("#login-panel").hidden = false;
}
function tabs() {
  $$(".admin-tab").forEach((b) =>
    b.addEventListener("click", () => {
      $$(".admin-tab").forEach((x) => x.classList.toggle("active", x === b));
      $$(".admin-pane").forEach((x) => {
        x.hidden = x.dataset.pane !== b.dataset.tab;
        x.classList.toggle("active", !x.hidden);
      });
    }),
  );
}
async function loadAll() {
  await Promise.all([
    loadAppointments(),
    loadSettings(),
    loadHolidays(),
    loadBlocked(),
    loadReadiness(),
  ]);
}
async function loadReadiness() {
  try {
    const c = await api("/api/config"),
      box = $("#booking-readiness");
    if (!c.bookingReadiness.length) {
      box.hidden = true;
      box.textContent = "";
      return;
    }
    box.textContent = `ONLINE BOOKING IS PAUSED until the clinic completes: ${c.bookingReadiness.join("; ")}.`;
    box.hidden = false;
  } catch (e) {
    message(e.message, true);
  }
}
async function loadAppointments() {
  try {
    const p = new URLSearchParams();
    if ($("#filter-status").value) p.set("status", $("#filter-status").value);
    if ($("#filter-day").value) p.set("day", $("#filter-day").value);
    if ($("#search-q").value.trim()) p.set("q", $("#search-q").value.trim());
    const d = await api(`/api/admin/appointments?${p}`);
    renderStats(d.stats);
    renderAppointments(d.appointments);
  } catch (e) {
    if (e.message.includes("sign in")) logout();
    else message(e.message, true);
  }
}
function renderStats(rows) {
  const counts = {};
  rows.forEach((x) => (counts[x.status] = x.count));
  const items = [
    ["All appointments", rows.reduce((a, x) => a + x.count, 0)],
    ["Awaiting review", counts.REQUEST_RECEIVED || 0],
    ["Confirmed", counts.CONFIRMED || 0],
    ["Cancelled / rejected", (counts.CANCELLED || 0) + (counts.REJECTED || 0)],
  ];
  $("#stats").innerHTML = items
    .map(
      ([k, v]) =>
        `<div class="stat-card"><span>${esc(k.toUpperCase())}</span><b>${v}</b></div>`,
    )
    .join("");
}
function renderAppointments(list) {
  const root = $("#appointments-list");
  if (!list.length) {
    root.innerHTML =
      '<div class="empty-state">No appointments match these filters.</div>';
    return;
  }
  root.innerHTML = list
    .map(
      (a) =>
        `<article class="appointment-card" data-ref="${esc(a.reference)}"><div class="appointment-main"><h3>${esc(a.name)} <span class="status-pill ${a.status.toLowerCase()}">${esc(statusText(a.status))}</span></h3><p><b>${esc(a.day)} · ${esc(fmtTime(a.start))}–${esc(fmtTime(a.end))} IST</b><br>${esc(a.service)}</p><p>${esc(a.phone)}${a.email ? `<br>${esc(a.email)}` : ""}<br>Age ${a.age}</p><p class="appointment-ref">${esc(a.reference)}</p></div><div class="appointment-actions"><button data-action="details">Details</button><a href="/api/admin/appointments/${encodeURIComponent(a.reference)}/document" target="_blank" rel="noopener">PDF</a>${a.status === "REQUEST_RECEIVED" ? '<button data-action="approve">Approve</button><button data-action="reject">Reject</button>' : ""}${a.status === "CONFIRMED" ? '<button data-action="cancel">Cancel</button>' : ""}${["REQUEST_RECEIVED", "CONFIRMED"].includes(a.status) ? '<button data-action="reschedule">Reschedule</button>' : ""}<button data-action="delete" class="danger-action">Delete record</button></div></article>`,
    )
    .join("");
  root
    .querySelectorAll(".appointment-card")
    .forEach((card) => card.addEventListener("click", handleCard));
}
async function handleCard(event) {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  const card = button.closest(".appointment-card"),
    ref = card.dataset.ref,
    action = button.dataset.action;
  try {
    if (action === "details") {
      const d = await api(`/api/admin/appointments/${encodeURIComponent(ref)}`);
      let old = card.querySelector(".appointment-detail");
      if (old) {
        old.remove();
        return;
      }
      const a = d.appointment,
        el = document.createElement("div");
      el.className = "appointment-detail";
      el.innerHTML = `<p><b>Request reason:</b> ${esc(a.reason || "Not provided")}</p><p><b>Created:</b> ${esc(a.createdAt)} · <b>Updated:</b> ${esc(a.updatedAt || "")}</p><p><b>Admin note:</b> ${esc(a.adminNote || "None")}</p><div class="event-list"><b>Status history</b><br>${d.events.map((e) => `${esc(e.createdAt)} · ${esc(e.actor)} · ${esc(e.action)}${e.details ? ` — ${esc(e.details)}` : ""}`).join("<br>")}</div>`;
      card.append(el);
      return;
    }
    if (action === "reschedule") {
      showReschedule(card, ref);
      return;
    }
    if (action === "delete") {
      if (
        !confirm(
          `Permanently delete appointment ${ref} and its audit history? This cannot be undone.`,
        )
      )
        return;
      await api(`/api/admin/appointments/${encodeURIComponent(ref)}`, {
        method: "DELETE",
      });
      message(
        "Appointment and audit history deleted from the live database. Check retained backups under the clinic retention policy.",
      );
      await loadAppointments();
      return;
    }
    const statuses = {
        approve: "CONFIRMED",
        reject: "REJECTED",
        cancel: "CANCELLED",
      },
      status = statuses[action];
    if (
      !confirm(
        `${action[0].toUpperCase() + action.slice(1)} appointment ${ref}? No notification will be sent automatically.`,
      )
    )
      return;
    const note = prompt("Optional note for the audit history:") || "";
    const d = await api(
      `/api/admin/appointments/${encodeURIComponent(ref)}/status`,
      { method: "POST", body: JSON.stringify({ status, note }) },
    );
    message(
      `${statusText(d.appointment.status)}. Contact the patient directly; no notification was sent.`,
    );
    await loadAppointments();
  } catch (e) {
    message(e.message, true);
  }
}
async function showReschedule(card, ref) {
  card.querySelector(".reschedule-panel")?.remove();
  const p = document.createElement("div");
  p.className = "reschedule-panel";
  p.innerHTML =
    '<label class="form-label">New date<input class="form-control rs-date" type="date" min="' +
    localToday() +
    '"></label><label class="form-label">Available time<select class="form-control rs-time"><option>Choose date first</option></select></label><button class="button rs-save" type="button">Save new time</button><button class="button button-quiet rs-cancel" type="button">Close</button><small>The new time is reserved when saved. Staff must contact the patient directly; no automatic message is sent.</small>';
  card.append(p);
  const date = p.querySelector(".rs-date"),
    time = p.querySelector(".rs-time");
  date.addEventListener("change", async () => {
    time.innerHTML = '<option value="">Loading…</option>';
    try {
      const d = await api(`/api/availability?day=${date.value}`);
      const slots = d.slots.filter((x) => x.available);
      time.innerHTML = slots.length
        ? slots
            .map(
              (s) =>
                `<option value="${s.start}">${esc(fmtTime(s.start))}–${esc(fmtTime(s.end))}</option>`,
            )
            .join("")
        : '<option value="">No available slots</option>';
    } catch (e) {
      message(e.message, true);
    }
  });
  p.querySelector(".rs-cancel").addEventListener("click", () => p.remove());
  p.querySelector(".rs-save").addEventListener("click", async () => {
    if (!date.value || !time.value) {
      message("Choose a new date and open time.", true);
      return;
    }
    try {
      await api(
        `/api/admin/appointments/${encodeURIComponent(ref)}/reschedule`,
        {
          method: "POST",
          body: JSON.stringify({ day: date.value, start: time.value }),
        },
      );
      message("Appointment rescheduled. Contact the patient directly; no notification was sent.");
      await loadAppointments();
    } catch (e) {
      message(e.message, true);
    }
  });
}
async function loadSettings() {
  try {
    const d = await api("/api/admin/settings");
    settings = d.settings;
    $("#setting-phone").value = settings.clinic_phone;
    $("#setting-whatsapp").value = settings.whatsapp_phone;
    $("#setting-duration").value = settings.slot_duration_minutes;
    $("#setting-services").value = JSON.parse(settings.services_json || "[]").join("\n");
    $("#setting-doctor-name").value = settings.doctor_name;
    $("#setting-experience").value = settings.doctor_experience_years;
    $("#setting-qualifications").value = settings.doctor_qualifications;
    $("#setting-privacy-notice").value = settings.privacy_notice || "";
    $("#setting-privacy-approved").checked = settings.privacy_notice_approved === "true";
    $("#setting-retention-days").value = settings.record_retention_days || "0";
    $("#setting-retention-approved").checked = settings.retention_policy_approved === "true";
    $("#setting-location-verified").checked = settings.location_status === "verified";
    $("#setting-doctor-verified").checked = settings.doctor_verified === "true";
    $("#setting-address").value = settings.clinic_address || "";
    $("#setting-location-note").value = settings.location_note || "";
    $("#setting-latitude").value = settings.location_latitude || "";
    $("#setting-longitude").value = settings.location_longitude || "";
    renderSchedule(JSON.parse(settings.schedule_json || "{}"));
  } catch (e) {
    message(e.message, true);
  }
}
function renderSchedule(schedule) {
  $("#schedule-fields").innerHTML = dayNames
    .map((day, i) => {
      const x = schedule[i] || {};
      return `<label class="schedule-row"><span>${day}</span><input aria-label="${day} opening time" type="time" step="900" data-day="${i}" data-edge="open" value="${esc(x.open || "")}"><input aria-label="${day} closing time" type="time" step="900" data-day="${i}" data-edge="close" value="${esc(x.close || "")}"></label>`;
    })
    .join("");
}
async function saveSettings(e) {
  e.preventDefault();
  const schedule = {};
  $$("[data-day]").forEach((i) => {
    const d = i.dataset.day;
    schedule[d] ||= { open: "", close: "" };
    schedule[d][i.dataset.edge] = i.value;
  });
  try {
    await api("/api/admin/settings", {
      method: "PUT",
      body: JSON.stringify({
        phone: $("#setting-phone").value,
        whatsapp: $("#setting-whatsapp").value,
        duration: Number($("#setting-duration").value),
        services: $("#setting-services").value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean),
        schedule,
        address: $("#setting-address").value,
        locationNote: $("#setting-location-note").value,
        latitude: $("#setting-latitude").value,
        longitude: $("#setting-longitude").value,
        doctorName: $("#setting-doctor-name").value,
        experienceYears: Number($("#setting-experience").value),
        qualifications: $("#setting-qualifications").value,
        privacyNotice: $("#setting-privacy-notice").value,
        retentionDays: Number($("#setting-retention-days").value),
        privacyNoticeApproved: $("#setting-privacy-approved").checked,
        retentionPolicyApproved: $("#setting-retention-approved").checked,
        locationVerified: $("#setting-location-verified").checked,
        doctorVerified: $("#setting-doctor-verified").checked,
      }),
    });
    message("Clinic settings saved. Public availability has been updated.");
    await loadAll();
  } catch (e) {
    message(e.message, true);
  }
}
function setupDoctorEditor() {
  const card = document.createElement("section");
  card.className = "admin-card";
  card.innerHTML =
    '<h3>Doctor profile</h3><p>Use the full professional name and add credentials only after verifying them.</p><div class="settings-grid"><label class="form-label">Professional name<input class="form-control" id="setting-doctor-name" maxlength="100"></label><label class="form-label">Years of experience<input class="form-control" id="setting-experience" type="number" min="0" max="70"></label><label class="form-label field-wide">Qualifications and registration<textarea class="form-control" id="setting-qualifications" rows="3" maxlength="300"></textarea></label></div><label class="check-row"><input id="setting-doctor-verified" type="checkbox"><span>I confirm the clinician identity, qualifications and registration details have been checked against reliable records.</span></label>';
  const locationCard = $("#setting-address").closest(".admin-card");
  const invalidateApprovalWhenEdited = [
    ["#setting-doctor-name", "#setting-doctor-verified"],
    ["#setting-experience", "#setting-doctor-verified"],
    ["#setting-qualifications", "#setting-doctor-verified"],
    ["#setting-address", "#setting-location-verified"],
    ["#setting-latitude", "#setting-location-verified"],
    ["#setting-longitude", "#setting-location-verified"],
    ["#setting-privacy-notice", "#setting-privacy-approved"],
    ["#setting-retention-days", "#setting-retention-approved"],
  ];
  invalidateApprovalWhenEdited.forEach(([field, approval]) => {
    $(field).addEventListener("input", () => { $(approval).checked = false; });
  });
  locationCard.parentElement.insertBefore(card, locationCard);
}
async function loadHolidays() {
  try {
    const d = await api("/api/admin/settings");
    holidays = d.holidays;
    $("#holiday-list").innerHTML = holidays.length
      ? holidays
          .map(
            (h) =>
              `<div class="simple-row"><span><b>${esc(h.day)}</b> ${esc(h.label)}</span><button type="button" data-holiday="${esc(h.day)}">Remove</button></div>`,
          )
          .join("")
      : '<div class="simple-row">No holidays added.</div>';
    $$("[data-holiday]").forEach((b) =>
      b.addEventListener("click", async () => {
        try {
          await api(`/api/admin/holidays/${b.dataset.holiday}`, {
            method: "DELETE",
          });
          await loadHolidays();
          message("Holiday removed.");
        } catch (e) {
          message(e.message, true);
        }
      }),
    );
  } catch (e) {
    message(e.message, true);
  }
}
async function addHoliday(e) {
  e.preventDefault();
  try {
    await api("/api/admin/holidays", {
      method: "POST",
      body: JSON.stringify({
        day: $("#holiday-date").value,
        label: $("#holiday-label").value,
      }),
    });
    $("#holiday-form").reset();
    await Promise.all([loadHolidays(), loadAppointments()]);
    message("Holiday added.");
  } catch (e) {
    message(e.message, true);
  }
}
async function loadBlocked() {
  try {
    const d = await api("/api/admin/blocked-slots");
    blocked = d.blocked;
    $("#blocked-list").innerHTML = blocked.length
      ? blocked
          .map(
            (x) =>
              `<div class="simple-row"><span><b>${esc(x.day)} ${esc(fmtTime(x.start))}–${esc(fmtTime(x.end))}</b> ${esc(x.reason)}</span><button type="button" data-unblock="${esc(x.day)}|${esc(x.start)}">Unblock</button></div>`,
          )
          .join("")
      : '<div class="simple-row">No times blocked.</div>';
    $$("[data-unblock]").forEach((b) =>
      b.addEventListener("click", async () => {
        const [day, start] = b.dataset.unblock.split("|");
        try {
          await api("/api/admin/blocked-slots", {
            method: "DELETE",
            body: JSON.stringify({ day, start }),
          });
          await loadBlocked();
          message("Slot unblocked.");
        } catch (e) {
          message(e.message, true);
        }
      }),
    );
  } catch (e) {
    message(e.message, true);
  }
}
async function updateBlockTimes() {
  const day = $("#block-date").value,
    select = $("#block-time");
  if (!day) {
    select.innerHTML = '<option value="">Choose date first</option>';
    return;
  }
  try {
    const d = await api(`/api/availability?day=${day}`);
    const slots = d.slots.filter((x) => x.available);
    select.innerHTML = slots.length
      ? slots
          .map(
            (s) =>
              `<option value="${s.start}">${esc(fmtTime(s.start))}–${esc(fmtTime(s.end))}</option>`,
          )
          .join("")
      : '<option value="">No available slots</option>';
  } catch (e) {
    message(e.message, true);
  }
}
async function addBlock(e) {
  e.preventDefault();
  try {
    await api("/api/admin/blocked-slots", {
      method: "POST",
      body: JSON.stringify({
        day: $("#block-date").value,
        start: $("#block-time").value,
        reason: $("#block-reason").value,
      }),
    });
    $("#block-reason").value = "";
    await Promise.all([loadBlocked(), loadAppointments()]);
    message("Time slot blocked.");
  } catch (e) {
    message(e.message, true);
  }
}
function init() {
  tabs();
  setupDoctorEditor();
  $("#login-form").addEventListener("submit", login);
  $("#logout").addEventListener("click", logout);
  $("#settings-form").addEventListener("submit", saveSettings);
  $("#holiday-form").addEventListener("submit", addHoliday);
  $("#block-form").addEventListener("submit", addBlock);
  $("#block-date").min = localToday();
  $("#block-date").addEventListener("change", updateBlockTimes);
  $("#holiday-date").min = localToday();
  $("#search-q").addEventListener("input", debounce(loadAppointments, 250));
  $("#filter-status").addEventListener("change", loadAppointments);
  $("#filter-day").addEventListener("change", loadAppointments);
  $("#clear-filter").addEventListener("click", () => {
    $("#search-q").value = "";
    $("#filter-status").value = "";
    $("#filter-day").value = "";
    loadAppointments();
  });
  checkSession();
}
function debounce(fn, ms) {
  let t;
  return () => {
    clearTimeout(t);
    t = setTimeout(fn, ms);
  };
}
init();
