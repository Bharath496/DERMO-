"use strict";
const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
let config = null,
  csrf = "",
  page = 1,
  chosenService = "",
  chosenStart = "",
  lastBooking = null;
const serviceOptions = $("#service-options"),
  dateInput = $("#booking-date"),
  slotBox = $("#slot-options"),
  slotStatus = $("#slot-status"),
  errorBox = $("#wizard-error");
const escapeHtml = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
function localToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}
function prettyDate(day) {
  return new Intl.DateTimeFormat("en-IN", {
    timeZone: "UTC",
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date(`${day}T12:00:00Z`));
}
function prettyTime(t) {
  const [h, m] = t.split(":").map(Number);
  return new Intl.DateTimeFormat("en-IN", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: "UTC",
  }).format(new Date(Date.UTC(2020, 0, 1, h, m)));
}

function refreshClinicStatus(schedule) {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Kolkata", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(now);
  const values = Object.fromEntries(parts.map((x) => [x.type, x.value]));
  const day = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(values.weekday);
  const time = values.hour + ":" + values.minute;
  const label = document.querySelector("#clinic-live-status");
  const clock = document.querySelector("#clinic-local-time");
  if (clock) clock.textContent = time + " IST";
  if (!label) return;
  const hours = schedule?.[day];
  if (!hours) { label.textContent = "Closed today"; return; }
  fetch("/api/availability?day=" + encodeURIComponent(localToday()))
    .then((r) => r.ok ? r.json() : null).catch(() => null)
    .then((data) => {
      if (!label.isConnected) return;
      if (data?.holiday) { label.textContent = "Closed today"; return; }
      if (time >= hours.open && time < hours.close) label.textContent = "Within listed clinic hours";
      else if (time < hours.open) label.textContent = "Opens at " + prettyTime(hours.open);
      else label.textContent = "Closed for today";
    });
}
async function refreshCsrf() {
  const r = await fetch("/api/csrf");
  if (!r.ok) throw new Error("Could not create a secure session.");
  csrf = (await r.json()).token;
}
async function request(url, options = {}) {
  const headers = {
    "Content-Type": "application/json",
    ...(options.headers || {}),
  };
  if (options.method && options.method !== "GET") {
    if (!csrf) await refreshCsrf();
    headers["x-csrf-token"] = csrf;
  }
  const r = await fetch(url, { ...options, headers });
  const type = r.headers.get("content-type") || "";
  if (!r.ok) {
    let data = {};
    try {
      data = type.includes("json") ? await r.json() : {};
    } catch {}
    throw new Error(data.error || "Something went wrong. Please try again.");
  }
  return type.includes("json") ? r.json() : r;
}
function showError(message, fieldId) {
  clearError();
  const heading = document.createElement("h4");
  heading.textContent = "There is a problem";
  const detail = document.createElement("p");
  detail.textContent = message;
  errorBox.append(heading, detail);
  if (fieldId) {
    const target = document.getElementById(fieldId);
    if (target) {
      const fieldError = document.createElement("span");
      fieldError.className = "field-error";
      fieldError.id = fieldId + "-error";
      fieldError.textContent = message;
      target.insertAdjacentElement("afterend", fieldError);
      target.setAttribute("aria-invalid", "true");
      target.setAttribute("aria-describedby", fieldError.id);
      const link = document.createElement("a");
      link.href = "#" + fieldId;
      link.textContent = "Go to the answer that needs attention";
      link.addEventListener("click", () => target.focus());
      errorBox.append(link);
    }
  }
  errorBox.hidden = false;
  errorBox.focus();
  errorBox.scrollIntoView({ block: "nearest", behavior: "smooth" });
}
function clearError() {
  errorBox.hidden = true;
  errorBox.replaceChildren();
  document.querySelectorAll(".field-error").forEach((node) => node.remove());
  document.querySelectorAll("[aria-invalid='true']").forEach((node) => {
    node.removeAttribute("aria-invalid");
    node.removeAttribute("aria-describedby");
  });
}
function showPage(n) {
  const changed = page !== n;
  page = n;
  clearError();
  $$(".wizard-page").forEach((x) => (x.hidden = Number(x.dataset.page) !== n));
  $$(".progress-step").forEach((x) => {
    const k = Number(x.dataset.progress);
    x.classList.toggle("active", k === n);
    x.classList.toggle("done", k < n);
    if (k === n) x.setAttribute("aria-current", "step");
    else x.removeAttribute("aria-current");
  });
  $(".wizard-progress").setAttribute("aria-label", `Step ${n} of 4`);
  if (changed) {
    const heading = document.querySelector(`.wizard-page[data-page="${n}"] .wizard-title h3`);
    heading?.setAttribute("tabindex", "-1");
    heading?.focus();
  }
}
function renderServiceOptions() {
  serviceOptions.replaceChildren();
  if (!config?.services?.includes(chosenService)) chosenService = "";
  for (const service of config?.services || []) {
    const item = document.createElement("label");
    item.className = `service-option${service === chosenService ? " selected" : ""}`;
    const input = document.createElement("input");
    input.type = "radio";
    input.name = "consultation-concern";
    input.value = service;
    input.checked = service === chosenService;
    input.addEventListener("change", () => {
      chosenService = service;
      renderServiceOptions();
    });
    const title = document.createElement("b");
    title.textContent = service;
    item.append(input, title);
    serviceOptions.append(item);
  }
}
function updateServiceCards() {
  const groups = [
    [
      "Heat rash / skin allergy",
      "Skin rash / itching",
      "Other skin concern",
    ],
    [
      "Eczema / dermatitis",
      "Psoriasis",
      "Skin infection concern",
      "Skin rash / itching",
    ],
    ["Hair fall / scalp concerns", "Nail concern"],
    ["Pigmentation / dark spots", "Cosmetic skin concern"],
  ];
  const descriptions = {
    "Heat rash / skin allergy": "Talk about heat-related rash, skin allergy or both.",
    "Skin rash / itching": "Discuss a rash, itching or skin irritation.",
    "General skin consultation":
      "A conversation about your skin concern with the dermatologist.",
    "Acne and acne-scar consultation":
      "Discuss acne, acne scars and related concerns.",
    "Other skin concern": "Talk through another skin concern.",
    "Eczema / dermatitis": "Discuss eczema, dermatitis and skin irritation.",
    Psoriasis: "A consultation about psoriasis concerns.",
    "Skin infection concern": "A consultation about a possible skin infection.",
    "Hair fall / scalp concerns":
      "Discuss hair fall, dandruff and scalp concerns.",
    "Nail concern": "Discuss a nail or nail-area concern.",
    "Pigmentation / dark spots": "Discuss pigmentation and dark spots.",
    "Cosmetic skin concern":
      "Ask about cosmetic dermatology during consultation.",
  };
  $$(".service-card").forEach((card, i) => {
    const choices = groups[i];
    card.hidden = false;
    card.querySelector("p").textContent = choices
      .map((x) => descriptions[x])
      .join(" ");
    const link = card.querySelector("a");
    link.dataset.service = choices[0];
    link.setAttribute("aria-label", `Book a consultation about ${choices[0]}`);
  });
}
async function loadSlots() {
  slotBox.innerHTML = "";
  chosenStart = "";
  if (!dateInput.value) {
    slotStatus.textContent = "Choose a date to see open times.";
    return;
  }
  slotStatus.textContent = "Checking open times…";
  try {
    const data = await request(
      `/api/availability?day=${encodeURIComponent(dateInput.value)}`,
    );
    if (data.holiday) {
      slotStatus.textContent = `Clinic closed: ${data.holiday}`;
      return;
    }
    const available = data.slots.filter((x) => x.available);
    if (!available.length) {
      slotStatus.textContent =
        "No open times on this date. Please choose another day.";
      return;
    }
    slotStatus.textContent = "Choose an available time (India Standard Time).";
    for (const slot of data.slots) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "slot-button";
      b.textContent = `${prettyTime(slot.start)} – ${prettyTime(slot.end)}`;
      b.disabled = !slot.available;
      b.setAttribute("aria-pressed", "false");
      b.addEventListener("click", () => {
        chosenStart = slot.start;
        $$(".slot-button", slotBox).forEach((x) => {
          x.classList.remove("selected");
          x.setAttribute("aria-pressed", "false");
        });
        b.classList.add("selected");
        b.setAttribute("aria-pressed", "true");
      });
      slotBox.append(b);
    }
  } catch (e) {
    slotStatus.textContent = e.message;
    slotStatus.classList.add("slot-error");
  }
}
function review() {
  const items = [
    ["Consultation", chosenService],
    ["Date", prettyDate(dateInput.value)],
    [
      "Time",
      `${prettyTime(chosenStart)} – ${prettyTime(addMinutes(chosenStart, config.duration))} IST`,
    ],
    ["Patient", $("#patient-name").value.trim()],
    ["Mobile", $("#patient-phone").value.trim()],
    ["Email", $("#patient-email").value.trim() || "Not provided"],
    ["Age", `${$("#patient-age").value} years`],
    ["Brief reason", $("#patient-reason").value.trim() || "Not provided"],
  ];
  $("#review-details").innerHTML = items
    .map(
      ([k, v]) =>
        `<div class="review-detail"><span>${escapeHtml(k)}</span><b>${escapeHtml(v)}</b></div>`,
    )
    .join("");
}
function addMinutes(t, n) {
  const [h, m] = t.split(":").map(Number),
    x = h * 60 + m + n;
  return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`;
}
function period(schedule, days) {
  const values = [
    ...new Set(
      days.map((d) =>
        schedule[d]
          ? `${prettyTime(schedule[d].open)} — ${prettyTime(schedule[d].close)}`
          : "Closed",
      ),
    ),
  ];
  return values.length === 1 ? values[0] : "Hours vary by day";
}
function dateAfterDays(day, count) {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + count);
  return d.toISOString().slice(0, 10);
}
function setupMap() {
  const verified = config.locationStatus === "verified" && config.address;
  const area = "Coimbatore, Tamil Nadu";
  const coords = verified && config.latitude && config.longitude ? `${config.latitude},${config.longitude}` : "";
  const query = verified ? (coords || config.address) : "Coimbatore, Tamil Nadu";
  $("#location-label").textContent = verified
    ? "Ramkumar Dermo Clinic"
    : "Coimbatore service area";
  $("#location-address").textContent = verified ? config.address : area;
  $("#map-address").textContent = verified ? config.address : area;
  $("#map-coordinate").textContent = verified && config.latitude && config.longitude
    ? `${Math.abs(config.latitude).toFixed(4)} ${config.latitude < 0 ? "S" : "N"} | ${Math.abs(config.longitude).toFixed(4)} ${config.longitude < 0 ? "W" : "E"}`
    : "Coimbatore, Tamil Nadu";
  $("#location-copy").textContent = verified
    ? "Visit Ramkumar Dermo Clinic at the address shown here. Use the pinned map location to plan your route."
    : `${config.locationNote} The map shows the general Coimbatore area only.`;
  $("#map-status").textContent = verified
    ? "CLINIC ADDRESS AND MAP PIN"
    : "LOCATION AWAITING VERIFICATION";
  $("#map-label").textContent = verified ? "Ramkumar Dermo Clinic" : "Coimbatore · Clinic location pending";
  $("#map-link").href =
    `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(coords || query)}`;
  $("#map-link").textContent = verified
    ? "Directions to Ramkumar Dermo Clinic in Google Maps ↗"
    : "Search the Coimbatore area on Google Maps ↗";
  $("#load-map").addEventListener("click", () => {
    const iframe = document.createElement("iframe");
    iframe.title = verified
      ? "Google Map showing the clinic address"
      : "Google Maps showing the Coimbatore service area";
    iframe.loading = "lazy";
    iframe.referrerPolicy = "no-referrer";
    iframe.allowFullscreen = true;
    iframe.src = `https://www.google.com/maps?q=${encodeURIComponent(query)}&output=embed`;
    $("#map-placeholder").replaceChildren(iframe);
  });
}
function validateDetails() {
  const name = $("#patient-name"),
    phone = $("#patient-phone"),
    email = $("#patient-email"),
    age = $("#patient-age");
  if (name.value.trim().length < 2) {
    showError("Please enter your full name.", "patient-name");
    return false;
  }
  if (!/^[6-9]\d{9}$/.test(phone.value.replace(/\s/g, ""))) {
    showError("Please enter a valid 10-digit Indian mobile number.", "patient-phone");
    return false;
  }
  if (email.value && !email.checkValidity()) {
    showError("Please check your email address.", "patient-email");
    return false;
  }
  if (!age.value || Number(age.value) < 1 || Number(age.value) > 120) {
    showError("Please enter an age from 1 to 120.", "patient-age");
    return false;
  }
  if (!$("#privacy-consent").checked || !$("#terms-consent").checked) {
    showError("Please accept both the privacy notice and booking terms.", !$("#privacy-consent").checked ? "privacy-consent" : "terms-consent");
    return false;
  }
  return true;
}
function renderSuccess(data) {
  lastBooking = data;
  const a = data.appointment;
  const root = $("#booking-success");
  const confirmed = a.status === "CONFIRMED";
  const statusLabel = confirmed ? "Confirmed appointment" : "Request received — awaiting clinic review";
  const location = config.address || "Street address pending verification · Coimbatore, Tamil Nadu";
  const email = a.email || "Not provided";
  $$(".wizard-page").forEach((x) => (x.hidden = true));
  $(".wizard-top").hidden = true;
  root.hidden = false;
  root.innerHTML = `
    <div class="success-mark no-print">✓</div>
    <p class="eyebrow no-print">ONLINE APPOINTMENT</p>
    <h3 class="no-print"></h3>
    <p class="no-print">Your appointment details are ready. Download or print the confirmation, and keep your private access code somewhere safe.</p>
    <div class="success-status no-print"></div>
    <div class="review-details no-print">
      <div class="review-detail"><span>Reference</span><b>${escapeHtml(a.reference)}</b></div>
      <div class="review-detail"><span>Consultation</span><b>${escapeHtml(a.service)}</b></div>
      <div class="review-detail"><span>Date & time</span><b>${escapeHtml(prettyDate(a.day))}<br>${escapeHtml(prettyTime(a.start))}–${escapeHtml(prettyTime(a.end))} IST</b></div>
    </div>
    <div class="access-code-box no-print"><span>PRIVATE ACCESS CODE · SHOWN ONCE</span><code>${escapeHtml(data.accessCode)}</code><small>Required with your reference to retrieve this appointment. It is not printed on the appointment document.</small></div>
    <p class="no-print">No email or WhatsApp notification was sent. For appointment changes or questions, call ${escapeHtml(config.phone)}.</p>
    <article class="print-sheet appointment-paper">
      <header class="paper-header">
        <div class="paper-brand"><span>R+</span><div><b>RAMKUMAR DERMO CLINIC</b><small>DERMATOLOGY CARE · COIMBATORE</small></div></div>
        <p>APPOINTMENT CONFIRMATION</p>
      </header>
      <div class="paper-status">${escapeHtml(statusLabel)}</div>
      <p class="paper-intro">Please keep this confirmation for your records and refer to the booking reference if you contact the clinic.</p>
      <div class="paper-reference"><small>BOOKING REFERENCE</small><b>${escapeHtml(a.reference)}</b></div>
      <h4>Patient details</h4>
      <dl>
        <dt>Patient name</dt><dd>${escapeHtml(a.name)}</dd>
        <dt>Mobile number</dt><dd>${escapeHtml(a.phone)}</dd>
        <dt>Age</dt><dd>${escapeHtml(a.age ? a.age + " years" : "Not provided")}</dd>
        <dt>Email</dt><dd>${escapeHtml(email)}</dd>
      </dl>
      <h4>Your visit</h4>
      <dl>
        <dt>Consultation</dt><dd>${escapeHtml(a.service)}</dd>
        <dt>Clinician</dt><dd>${escapeHtml(config.doctor || "Clinic clinician")}</dd>
        <dt>Appointment date</dt><dd>${escapeHtml(prettyDate(a.day))}</dd>
        <dt>Appointment time</dt><dd>${escapeHtml(prettyTime(a.start))} – ${escapeHtml(prettyTime(a.end))} IST</dd>
        <dt>Clinic contact</dt><dd>${escapeHtml(config.phone)}</dd>
        <dt>Clinic location</dt><dd>${escapeHtml(location)}</dd>
      </dl>
      <h4>Before you arrive</h4>
      <p>Please plan to arrive around 10 minutes before your scheduled time. Bring this confirmation and any previous prescriptions or reports you would like to discuss. If you need to change or cancel your visit, contact the clinic using the number above.</p>
      <footer>Generated digitally by Ramkumar Dermo Clinic. This is an appointment record only, not a medical certificate or prescription.</footer>
    </article>
    <div class="success-actions no-print">
      <button type="button" class="button button-primary" id="download-pdf">Download appointment confirmation ↓</button>
      <button type="button" class="button button-quiet" id="print-document">Print confirmation</button>
      <a class="button button-quiet" href="/manage">Manage / look up appointment</a>
      <button type="button" class="button button-quiet" id="copy-details">Copy reference & code</button>
    </div>`;
  root.querySelector("h3").textContent = confirmed
    ? `Your appointment is confirmed, ${a.name}.`
    : `Appointment status: ${a.status}.`;
  const statusBox = root.querySelector(".success-status");
  statusBox.textContent = confirmed
    ? "CONFIRMED — YOUR SELECTED TIME IS RESERVED."
    : "REQUEST RECEIVED — THE CLINIC MUST REVIEW THIS REQUEST.";
  root.querySelector("#download-pdf").addEventListener("click", downloadDocument);
  root.querySelector("#print-document").addEventListener("click", () => window.print());
  root.querySelector("#copy-details").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(`Appointment reference: ${a.reference}\\nPrivate access code: ${data.accessCode}`);
      root.querySelector("#copy-details").textContent = "Copied";
    } catch {
      root.querySelector("#copy-details").textContent = "Copy unavailable";
    }
  });
  root.scrollIntoView({ behavior: "smooth", block: "start" });
}
async function downloadDocument() {
  if (!lastBooking) return;
  try {
    const response = await fetch("/api/patient/document", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": csrf },
      body: JSON.stringify({
        reference: lastBooking.appointment.reference,
        accessCode: lastBooking.accessCode,
      }),
    });
    if (!response.ok) {
      const d = await response.json();
      throw new Error(d.error || "Unable to create document.");
    }
    const blob = await response.blob(),
      url = URL.createObjectURL(blob),
      a = document.createElement("a");
    a.href = url;
    a.download = `${lastBooking.appointment.reference}-appointment.pdf`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (e) {
    showError(e.message);
  }
}
async function submit() {
  clearError();
  if (!config?.bookingEnabled) {
    showError("Online booking is temporarily unavailable. Please call the clinic.");
    return;
  }
  const button = $("#submit-booking");
  button.disabled = true;
  button.textContent = "Sending request…";
  try {
    const data = await request("/api/appointments", {
      method: "POST",
      body: JSON.stringify({
        name: $("#patient-name").value.trim(),
        phone: $("#patient-phone").value.replace(/\s/g, ""),
        email: $("#patient-email").value.trim(),
        age: Number($("#patient-age").value),
        service: chosenService,
        day: dateInput.value,
        start: chosenStart,
        reason: $("#patient-reason").value.trim(),
        consent: $("#privacy-consent").checked,
        terms: $("#terms-consent").checked,
      }),
    });
    renderSuccess(data);
  } catch (e) {
    showError(e.message);
    button.disabled = false;
    button.innerHTML = "Confirm and book <span>→</span>";
    if (e.message.includes("no longer available")) {
      showPage(2);
      loadSlots();
    }
  }
}
async function init() {
  $("#year").textContent = new Date().getFullYear();
  const menu = $(".menu-toggle");
  menu.addEventListener("click", () => {
    const open = $(".main-nav").classList.toggle("open");
    menu.setAttribute("aria-expanded", String(open));
  });
  $$(".main-nav a").forEach((a) =>
    a.addEventListener("click", () => {
      $(".main-nav").classList.remove("open");
      menu.setAttribute("aria-expanded", "false");
    }),
  );
  try {
    config = await request("/api/config");
    refreshClinicStatus(config.schedule);
    window.setInterval(() => refreshClinicStatus(config.schedule), 60_000);
    await refreshCsrf();
    renderServiceOptions();
    updateServiceCards();
    dateInput.min = localToday();
    dateInput.max = dateAfterDays(localToday(), 90);
    dateInput.value = localToday();
    const digits = config.phone.replace(/\D/g, "");
    const international = digits.length === 10 ? `+91${digits}` : `+${digits}`;
    const readable =
      digits.length === 10
        ? `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`
        : international;
    $("#phone-link").href = `tel:${international}`;
    $("#phone-link").textContent = `Call ${readable}`;
    $("#contact-call").href = `tel:${international}`;
    $("#contact-phone-text").textContent = readable;
    const wa = config.whatsapp.replace(/\D/g, "");
    $("#contact-whatsapp").href =
      `https://wa.me/${wa.length === 10 ? `91${wa}` : wa}`;
    $(".doctor-name").textContent = config.doctor;
    $(".doctor-role").textContent = config.doctorRole;
    $(".doctor-experience").textContent = config.experience;
    $(".doctor-bio").textContent = /pending verification/i.test(config.qualifications)
      ? "Professional profile details will be published after the clinic verifies qualifications and registration information."
      : config.qualifications;
    $("#weekday-hours").textContent = period(config.schedule, [1, 2, 3, 4, 5]);
    $("#weekend-hours").textContent = period(config.schedule, [0, 6]);
    const openDays = Object.keys(config.schedule).length;
    $("#hours-seal").innerHTML = openDays
      ? `SCHEDULE<br><span>${openDays === 7 ? "7 DAYS" : `${openDays} DAYS`}</span>`
      : "VISITS<br><span>BY CALL</span>";
    setupMap();
    $("#booking-phone-link").textContent = readable;
    const bookingDisabled = $("#booking-disabled");
    bookingDisabled.hidden = config.bookingEnabled;
    $(".wizard-top").hidden = !config.bookingEnabled;
    $$(".wizard-page").forEach((x) => (x.hidden = !config.bookingEnabled || Number(x.dataset.page) !== 1));
    if (!config.bookingEnabled) {
      $("#booking-readiness-list").innerHTML = (config.bookingReadiness || [])
        .map((item) => `<li>${escapeHtml(item)}</li>`)
        .join("");
    } else {
      showPage(1);
    }
    $("#privacy-notice").textContent = config.privacyNotice;
    const retentionText = config.retentionDays
      ? `${config.retentionDays} days under the clinic's approved policy`
      : "not configured; automatic deletion is not active";
    $(".privacy-system-note").textContent =
      `Appointment details are stored so authorised clinic staff can manage the request. Records are retained for ${retentionText}. Avoid adding sensitive medical history to the optional reason field. Appointment lookup requires the private reference and access code shown after submission. Email and WhatsApp notifications are not configured. The optional map loads from Google only after you request it.`;
  } catch (e) {
    showError(
      "Booking could not be loaded. Refresh the page or call the clinic.",
    );
  }
  dateInput.addEventListener("change", () => {
    slotStatus.classList.remove("slot-error");
    loadSlots();
  });
  $$("[data-next]").forEach((b) =>
    b.addEventListener("click", () => {
      clearError();
      const n = Number(b.dataset.next);
      if (page === 1 && !chosenService)
        return showError("Choose a consultation type to continue.", "service-options");
      if (page === 2 && (!chosenStart || !dateInput.value))
        return showError(!dateInput.value ? "Choose an appointment date." : "Choose an available appointment time.", !dateInput.value ? "booking-date" : "slot-options");
      if (page === 3 && !validateDetails()) return;
      if (n === 2) loadSlots();
      if (n === 4) review();
      showPage(n);
    }),
  );
  $$("[data-back]").forEach((b) =>
    b.addEventListener("click", () => showPage(Number(b.dataset.back))),
  );
  $("#submit-booking").addEventListener("click", submit);
  $$("[data-service]").forEach((a) =>
    a.addEventListener("click", () => {
      if (!config?.bookingEnabled) return;
      const target = a.dataset.service;
      chosenService = config?.services.includes(target)
        ? target
        : config?.services[0] || "";
      setTimeout(() => {
        renderServiceOptions();
        showPage(1);
      }, 0);
    }),
  );
}
init();
