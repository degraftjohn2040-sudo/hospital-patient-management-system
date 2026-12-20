const state = {
  patients: [],
  recent: [],
  total: 0,
  status: "All",
  search: "",
  page: 1,
  pageSize: 25,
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
  const headers = new Headers(options.headers || {});
  if (options.body) headers.set("Content-Type", "application/json");
  const response = await fetch(path, { ...options, headers });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || "Request failed");
  return body;
}

async function loadPatients() {
  const params = new URLSearchParams({
    page: String(state.page),
    pageSize: String(state.pageSize),
    search: state.search,
    status: state.status,
  });
  const result = await api(`/api/patients?${params}`);
  state.patients = result.data;
  state.total = result.pagination.total;
  renderPatients();
}

async function loadDashboard() {
  const data = await api("/api/dashboard");
  $("#totalPatients").textContent = data.total;
  $("#admissionsCount").textContent = data.admissions;
  $("#criticalCount").textContent = data.critical;
  state.recent = data.recent;
  $("#recentPatients").innerHTML = state.recent.map((patient) => `
    <tr>
      <td><div class="patient-cell"><div class="patient-avatar">${escapeHtml(initials(patient.name))}</div><div><strong>${escapeHtml(patient.name)}</strong><span>${escapeHtml(patient.mrn)}</span></div></div></td>
      <td>${escapeHtml(patient.mrn)}</td>
      <td>${escapeHtml(patient.diagnosis || "—")}</td>
      <td><span class="status status-${escapeHtml(patient.status.toLowerCase())}">${escapeHtml(patient.status)}</span></td>
      <td><button class="row-action" type="button" data-edit="${escapeHtml(patient.id)}" aria-label="Edit ${escapeHtml(patient.name)}">•••</button></td>
    </tr>`).join("");
  $("#emptyActivity").classList.toggle("hidden", state.recent.length > 0);
  if (state.recent.length === 0) $("#recentPatients").innerHTML = '<tr><td class="empty-row" colspan="5">No patient records yet.</td></tr>';
}

function patientRow(patient) {
  return `
    <tr>
      <td><div class="patient-cell"><div class="patient-avatar">${escapeHtml(initials(patient.name))}</div><div><strong>${escapeHtml(patient.name)}</strong><span>${escapeHtml(patient.mrn)}</span></div></div></td>
      <td>${escapeHtml(patient.age ?? "—")} / ${escapeHtml(patient.gender || "—")}</td>
      <td>${escapeHtml(patient.diagnosis || "—")}</td>
      <td>${escapeHtml(patient.room || "—")}</td>
      <td>${escapeHtml(patient.doctor || "—")}</td>
      <td><span class="status status-${escapeHtml(patient.status.toLowerCase())}">${escapeHtml(patient.status)}</span></td>
      <td><button class="row-action" type="button" data-edit="${escapeHtml(patient.id)}" aria-label="Edit ${escapeHtml(patient.name)}">•••</button></td>
    </tr>`;
}

function renderPatients() {
  $("#patientsTable").innerHTML = state.patients.length
    ? state.patients.map(patientRow).join("")
    : '<tr><td class="empty-row" colspan="7">No patients match your filters.</td></tr>';
  $("#allCount").textContent = state.total;
  const first = state.total === 0 ? 0 : (state.page - 1) * state.pageSize + 1;
  const last = Math.min(state.page * state.pageSize, state.total);
  $("#paginationLabel").textContent = `${first}–${last} of ${state.total} patients`;
  $("#previousPage").disabled = state.page <= 1;
  $("#nextPage").disabled = last >= state.total;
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
  patient.age = Number(patient.age);
  try {
    if (id) await api(`/api/patients/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(patient) });
    else await api("/api/patients", { method: "POST", body: JSON.stringify(patient) });
    closeModal();
    await Promise.all([loadPatients(), loadDashboard()]);
    showToast(id ? "Patient record updated" : "Patient added successfully");
  } catch (error) {
    showToast(error.message);
  }
}

async function refreshPatients() {
  try {
    await loadPatients();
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
  state.page = 1;
  if (event.target.value && $("#patientsView").classList.contains("hidden")) setView("patients");
  clearTimeout(window.searchTimer);
  window.searchTimer = setTimeout(refreshPatients, 250);
});

$("#statusFilters").addEventListener("click", (event) => {
  const button = event.target.closest("[data-status]");
  if (!button) return;
  state.status = button.dataset.status;
  state.page = 1;
  $$(".filter-tab").forEach((tab) => tab.classList.toggle("active", tab === button));
  refreshPatients();
});

$("#previousPage").addEventListener("click", () => {
  if (state.page > 1) {
    state.page--;
    refreshPatients();
  }
});
$("#nextPage").addEventListener("click", () => {
  if (state.page * state.pageSize < state.total) {
    state.page++;
    refreshPatients();
  }
});

document.addEventListener("click", (event) => {
  const editButton = event.target.closest("[data-edit]");
  if (editButton) {
    const patient = [...state.patients, ...state.recent].find((item) => item.id === editButton.dataset.edit);
    if (patient) openModal(patient);
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") closeModal();
});

async function initialize() {
  try {
    const [session] = await Promise.all([api("/api/session"), loadDashboard(), loadPatients()]);
    $("#profileName").textContent = session.name;
    $("#profileRole").textContent = session.roles.join(", ") || "Authenticated staff";
  } catch (error) {
    showToast(error.message);
  }
}

const now = new Date();
$("#todayLabel").textContent = now.toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" });
initialize();
