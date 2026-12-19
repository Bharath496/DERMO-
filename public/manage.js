"use strict";
let csrf = "";
const $ = (s) => document.querySelector(s);
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
async function init() {
  csrf = (await (await fetch("/api/csrf")).json()).token;
  $("#lookup-form").addEventListener("submit", lookup);
}
async function lookup(event) {
  event.preventDefault();
  $("#lookup-error").hidden = true;
  $("#lookup-result").hidden = true;
  try {
    const body = {
      reference: $("#reference").value.trim().toUpperCase(),
      accessCode: $("#access-code").value.trim(),
    };
    const r = await fetch("/api/patient/lookup", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-csrf-token": csrf },
      body: JSON.stringify(body),
    });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error);
    const a = data.appointment,
      labels = {
        REQUEST_RECEIVED: "Request received — waiting for clinic review",
        CONFIRMED: "Confirmed",
        REJECTED: "Rejected",
        CANCELLED: "Cancelled",
      };
    const rows = [
      ["Status", labels[a.status] || a.status],
      ["Reference", a.reference],
      ["Patient", a.name],
      ["Consultation", a.service],
      ["Date", a.day],
      ["Time", `${a.start} – ${a.end} IST`],
      ["Contact", a.phone],
    ];
    const statusNote =
      a.status === "CONFIRMED"
        ? "This appointment is confirmed. Call the clinic for enquiries or changes."
        : "This appointment request is awaiting clinic review. Call the clinic for enquiries or changes.";
    $("#lookup-result").innerHTML =
      `<table>${rows.map(([k, v]) => `<tr><td>${esc(k)}</td><td>${esc(v)}</td></tr>`).join("")}</table><p>${esc(statusNote)}</p><div class="print-sheet"><h2>RAMKUMAR DERMO CLINIC</h2><p>DERMATOLOGY · APPOINTMENT DOCUMENT</p><h3>${esc(labels[a.status] || a.status)}</h3><dl>${rows.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl><p>${esc(statusNote)}</p></div><button id="lookup-pdf" class="button no-print" type="button">Download current appointment document ↓</button> <button id="lookup-print" class="button button-quiet no-print" type="button">Print appointment</button>`;
    $("#lookup-result").hidden = false;
    $("#lookup-pdf").addEventListener("click", () => download(body));
    $("#lookup-print").addEventListener("click", () => window.print());
  } catch (e) {
    $("#lookup-error").textContent = e.message;
    $("#lookup-error").hidden = false;
  }
}
async function download(body) {
  const r = await fetch("/api/patient/document", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-csrf-token": csrf },
    body: JSON.stringify(body),
  });
  if (!r.ok) {
    $("#lookup-error").textContent =
      "Unable to create document. Please try again.";
    $("#lookup-error").hidden = false;
    return;
  }
  const blob = await r.blob(),
    url = URL.createObjectURL(blob),
    a = document.createElement("a");
  a.href = url;
  a.download = `${body.reference}-appointment.pdf`;
  a.click();
  URL.revokeObjectURL(url);
}
init();
