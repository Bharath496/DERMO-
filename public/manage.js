"use strict";
let csrf = "";
const $ = (selector) => document.querySelector(selector);
const prettyDate = (day) => new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(String(day).slice(0, 10) + "T12:00:00Z"));
const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]));
async function getCsrf() {
  const response = await fetch("/api/csrf", { credentials: "same-origin" });
  if (!response.ok) throw new Error("Secure appointment lookup is temporarily unavailable.");
  csrf = (await response.json()).token;
}
async function request(url, options = {}) {
  if (!csrf) await getCsrf();
  const response = await fetch(url, {
    credentials: "same-origin",
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
      ...(options.method && options.method !== "GET" ? { "x-csrf-token": csrf } : {})
    }
  });
  const type = response.headers.get("content-type") || "";
  if (!response.ok) {
    let data = {};
    try { data = type.includes("json") ? await response.json() : {}; } catch {}
    throw new Error(data.error || "Unable to complete this request. Please try again.");
  }
  return type.includes("json") ? response.json() : response;
}
function showError(message) {
  $("#lookup-error").textContent = message;
  $("#lookup-error").hidden = false;
  $("#lookup-error").focus();
}
async function init() {
  try {
    await getCsrf();
    $("#lookup-form").addEventListener("submit", lookup);
  } catch (error) {
    showError(error.message);
  }
}
async function lookup(event) {
  event.preventDefault();
  $("#lookup-error").hidden = true;
  $("#lookup-result").hidden = true;
  const body = {
    reference: $("#reference").value.trim().toUpperCase(),
    accessCode: $("#access-code").value.trim()
  };
  const button = $("#lookup-form button[type=submit]");
  button.disabled = true;
  try {
    const data = await request("/api/patient/lookup", {
      method: "POST",
      body: JSON.stringify(body)
    });
    const appointment = data.appointment;
    const labels = {
      REQUEST_RECEIVED: "Request received — waiting for clinic review",
      CONFIRMED: "Confirmed",
      REJECTED: "Not approved",
      CANCELLED: "Cancelled"
    };
    const rows = [
      ["Status", labels[appointment.status] || appointment.status],
      ["Reference", appointment.reference],
      ["Patient", appointment.name],
      ["Mobile", appointment.phone],
      ["Age", appointment.age ? appointment.age + " years" : "Not provided"],
      ["Email", appointment.email || "Not provided"],
      ["Consultation", appointment.service],
      ["Date", prettyDate(appointment.day)],
      ["Time", appointment.start + " – " + appointment.end + " IST"]
    ];
    const note = appointment.status === "CONFIRMED"
      ? "This appointment is confirmed. Call the clinic for enquiries or changes."
      : "This appointment is not currently confirmed. Call the clinic for assistance.";
    $("#lookup-result").innerHTML =
      `<table>${rows.map(([key, value]) => `<tr><td>${esc(key)}</td><td>${esc(value)}</td></tr>`).join("")}</table><p>${esc(note)}</p><div class="print-sheet"><h2>RAMKUMAR DERMO CLINIC</h2><p>DERMATOLOGY · APPOINTMENT RECORD</p><h3>${esc(labels[appointment.status] || appointment.status)}</h3><dl>${rows.map(([key, value]) => `<dt>${esc(key)}</dt><dd>${esc(value)}</dd>`).join("")}</dl><p>${esc(note)}</p></div><button id="lookup-pdf" class="button button-primary" type="button">Download appointment PDF ↓</button> <button id="lookup-print" class="button button-quiet" type="button">Print record</button>`;
    $("#lookup-result").hidden = false;
    $("#lookup-pdf").addEventListener("click", () => download(body));
    $("#lookup-print").addEventListener("click", () => window.print());
  } catch (error) {
    showError(error.message);
  } finally {
    button.disabled = false;
  }
}
async function download(body) {
  const button = $("#lookup-pdf");
  button.disabled = true;
  try {
    const response = await request("/api/patient/document", {
      method: "POST",
      body: JSON.stringify(body)
    });
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = body.reference + "-appointment.pdf";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (error) {
    showError(error.message);
  } finally {
    button.disabled = false;
  }
}
init();
