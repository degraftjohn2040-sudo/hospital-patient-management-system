const state = {
  patients: [],
  status: "All",
  search: "",
};

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const escapeHtml = (value = "") =>
  String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#039;",
  })[character]);

function initials(name = "") {
  return name.split(" ").filter(Boolean).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "PT";
}

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: options.body ? { "Content-Type": "application/json" } : undefined,
  });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "Request failed");
  return body;
}

async function loadPatients() {
  state.patients = await api("/api/patients");
  render();
}

function statusClass(status) {
  return `status-${String(status).toLowerCase()}`;
}

function patientRow(patient) {
  return `
    <tr>
      <td><div class="patient-cell"><div class="patient-avatar">${escapeHtml(initials(patient.name))}</div><div><strong>${escapeHtml(patient.name)}</strong><span>${escapeHtml(patient.mrn)}</span></div></div></td>
      <td>${escapeHtml(patient.age || "—")} / ${escapeHtml(patient.gender || "—")}</td>
      <td>${escapeHtml(patient.diagnosis || "—")}</td>
      <td>${escapeHtml(patient.room || "—")}</td>
      <td>${escapeHtml(patient.doctor || "—")}</td>
      <td><span class="status ${statusClass(patient.status)}">${escapeHtml(patient.status)}</span></td>
      <td><button class="row-action" type="button" data-edit="${escapeHtml(patient.id)}" aria-label="Edit ${escapeHtml(patient.name)}">•••</button></td>
    </tr>`;
}

function render() {
  const patients = state.patients;
  const active = patients.filter((patient) => patient.status !== "Discharged");
  $("#totalPatients").textContent = patients.length;
  $("#admissionsCount").textContent = active.length;
  $("#criticalCount").textContent = patients.filter((patient) => patient.status === "Critical").length;
  $("#allCount").textContent = patients.length;

  const filtered = patients.filter((patient) => {
    const matchesStatus = state.status === "All" || patient.status === state.status;
    const haystack = [patient.name, patient.mrn, patient.diagnosis, patient.doctor, patient.room].join(" ").toLowerCase();
    return matchesStatus && haystack.includes(state.search.toLowerCase());
  });

  $("#recentPatients").innerHTML = patients.slice(0, 5).map((patient) => `
    <tr>
      <td><div class="patient-cell"><div class="patient-avatar">${escapeHtml(initials(patient.name))}</div><div><strong>${escapeHtml(patient.name)}</strong><span>${escapeHtml(patient.age)} yrs · ${escapeHtml(patient.gender)}</span></div></div></td>
      <td>${escapeHtml(patient.mrn)}</td>
      <td>${escapeHtml(patient.diagnosis || "—")}</td>
      <td><span class="status ${statusClass(patient.status)}">${escapeHtml(patient.status)}</span></td>
      <td><button class="row-action" type="button" data-edit="${escapeHtml(patient.id)}" aria-label="Edit ${escapeHtml(patient.name)}">•••</button></td>
    </tr>`).join("");

  $("#patientsTable").innerHTML = filtered.length
    ? filtered.map(patientRow).join("")
    : `<tr><td colspan="7" style="height:160px;text-align:center;color:#87938f">No patients match your filters.</td></tr>`;
}

function setView(view) {
  $$(".nav-item[data-view]").forEach((item) => item.classList.toggle("active", item.dataset.view === view));
  $("#dashboardView").classList.toggle("hidden", view !== "dashboard");
  $("#patientsView").classList.toggle("hidden", view !== "patients");
  $("#placeholderView").classList.toggle("hidden", !["appointments", "staff", "reports"].includes(view));
  if (["appointments", "staff", "reports"].includes(view)) {
    const title = view[0].toUpperCase() + view.slice(1);
    $("#placeholderTitle").textContent = title;
    $("#placeholderName").textContent = title;
  }
  $("#sidebar").classList.remove("open");
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function openModal(patient = null) {
  const form = $("#patientForm");
  form.reset();
  $("#modalTitle").textContent = patient ? "Edit patient" : "New patient";
  if (patient) {
    for (const [key, value] of Object.entries(patient)) {
      if (form.elements[key]) form.elements[key].value = value ?? "";
    }
  } else {
    form.elements.admitted.value = new Date().toISOString().slice(0, 10);
  }
  $("#patientModal").hidden = false;
  setTimeout(() => form.elements.name.focus(), 30);
}

function closeModal() {
  $("#patientModal").hidden = true;
}

let toastTimer;
function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
}

async function savePatient(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const id = form.get("id");
  const patient = Object.fromEntries([...form.entries()].filter(([key]) => key !== "id"));
  for (const key of ["age"]) patient[key] = Number(patient[key]);
  try {
    if (id) await api(`/api/patients/${encodeURIComponent(id)}`, { method: "PUT", body: JSON.stringify(patient) });
    else await api("/api/patients", { method: "POST", body: JSON.stringify(patient) });
    closeModal();
    await loadPatients();
    showToast(id ? "Patient record updated" : "Patient added successfully");
  } catch (error) {
    showToast(error.message);
  }
}

$$(".nav-item[data-view]").forEach((item) => item.addEventListener("click", () => setView(item.dataset.view)));
$$("[data-view-link]").forEach((item) => item.addEventListener("click", () => setView(item.dataset.viewLink)));
$("#addPatientButton").addEventListener("click", () => openModal());
$("#closeModal").addEventListener("click", closeModal);
$("#cancelModal").addEventListener("click", closeModal);
$("#patientModal").addEventListener("click", (event) => {
  if (event.target === $("#patientModal")) closeModal();
});
$("#patientForm").addEventListener("submit", savePatient);
$("#menuButton").addEventListener("click", () => $("#sidebar").classList.toggle("open"));
$("#globalSearch").addEventListener("input", (event) => {
  state.search = event.target.value;
  render();
  if (event.target.value && $("#patientsView").classList.contains("hidden")) setView("patients");
});

$("#statusFilters").addEventListener("click", (event) => {
  const button = event.target.closest("[data-status]");
  if (!button) return;
  state.status = button.dataset.status;
  $$(".filter-tab").forEach((tab) => tab.classList.toggle("active", tab === button));
  render();
});

document.addEventListener("click", (event) => {
  const editButton = event.target.closest("[data-edit]");
  if (editButton) openModal(state.patients.find((patient) => patient.id === editButton.dataset.edit));
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeModal();
});

const now = new Date();
$("#todayLabel").textContent = now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });

loadPatients().catch((error) => showToast(error.message));
