import { isoToLocalDateTime, localDateInZone, localDateTimeToIso, shiftDate } from "./date-time.js";

const state = {
  patients: [],
  recent: [],
  providers: [],
  appointments: [],
  staff: [],
  staffTotal: 0,
  activeStaff: 0,
  report: null,
  total: 0,
  roles: [],
  timeZone: "UTC",
  status: "All",
  appointmentStatus: "All",
  appointmentSearch: "",
  staffSearch: "",
  search: "",
  page: 1,
  appointmentPage: 1,
  staffPage: 1,
  pageSize: 25,
  appointmentPageSize: 50,
  activeView: "dashboard",
  reportRange: null,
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

function formatTime(value, options = {}) {
  return new Intl.DateTimeFormat(undefined, {
    timeZone: state.timeZone,
    dateStyle: "medium",
    timeStyle: "short",
    ...options,
  }).format(new Date(value));
}

function formatClock(value) {
  return new Intl.DateTimeFormat(undefined, {
    timeZone: state.timeZone,
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

async function api(url, options = {}) {
  const headers = new Headers(options.headers || {});
  if (options.body) headers.set("Content-Type", "application/json");
  const response = await fetch(url, { ...options, headers });
  const contentType = response.headers.get("content-type") || "";
  const body = contentType.includes("application/json") ? await response.json() : await response.text();
  if (!response.ok) throw new Error(body.error || "Request failed");
  return body;
}

function reportDateParams() {
  return new URLSearchParams({ from: $("#reportFrom").value, to: $("#reportTo").value });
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
  $("#appointmentsCount").textContent = data.appointmentsToday;
  $("#appointmentTimeZone").textContent = state.timeZone;
  state.recent = data.recent;
  $("#recentPatients").innerHTML = state.recent.length
    ? state.recent.map((patient) => `
      <tr>
        <td><div class="patient-cell"><div class="patient-avatar">${escapeHtml(initials(patient.name))}</div><div><strong>${escapeHtml(patient.name)}</strong><span>${escapeHtml(patient.mrn)}</span></div></div></td>
        <td>${escapeHtml(patient.mrn)}</td><td>${escapeHtml(patient.diagnosis || "—")}</td>
        <td><span class="status status-${escapeHtml(patient.status.toLowerCase())}">${escapeHtml(patient.status)}</span></td>
        <td><button class="row-action" type="button" data-edit-patient="${escapeHtml(patient.id)}" aria-label="Edit ${escapeHtml(patient.name)}">•••</button></td>
      </tr>`).join("")
    : '<tr><td class="empty-row" colspan="5">No patient records yet.</td></tr>';

  $("#todayAppointments").innerHTML = data.todayAppointments.length
    ? data.todayAppointments.map((appointment, index) => `
      <div class="timeline-item">
        <span class="timeline-dot ${index % 2 ? "blue-dot" : "teal-dot"}"></span>
        <div><strong>${escapeHtml(formatClock(appointment.startsAt))} · ${escapeHtml(appointment.patientName)}</strong>
          <p>${escapeHtml(appointment.clinicianName)}</p><time>${escapeHtml(appointment.status)}</time></div>
      </div>`).join("")
    : '<div class="empty-activity">No appointments scheduled today.</div>';
}

function renderPatients() {
  $("#patientsTable").innerHTML = state.patients.length
    ? state.patients.map((patient) => `
      <tr>
        <td><div class="patient-cell"><div class="patient-avatar">${escapeHtml(initials(patient.name))}</div><div><strong>${escapeHtml(patient.name)}</strong><span>${escapeHtml(patient.mrn)}</span></div></div></td>
        <td>${escapeHtml(patient.age ?? "—")} / ${escapeHtml(patient.gender || "—")}</td>
        <td>${escapeHtml(patient.diagnosis || "—")}</td><td>${escapeHtml(patient.room || "—")}</td><td>${escapeHtml(patient.doctor || "—")}</td>
        <td><span class="status status-${escapeHtml(patient.status.toLowerCase())}">${escapeHtml(patient.status)}</span></td>
        <td><button class="row-action" type="button" data-edit-patient="${escapeHtml(patient.id)}" aria-label="Edit ${escapeHtml(patient.name)}">•••</button></td>
      </tr>`).join("")
    : '<tr><td class="empty-row" colspan="7">No patients match your filters.</td></tr>';
  $("#allCount").textContent = state.total;
  const first = state.total === 0 ? 0 : (state.page - 1) * state.pageSize + 1;
  const last = Math.min(state.page * state.pageSize, state.total);
  $("#paginationLabel").textContent = `${first}–${last} of ${state.total} patients`;
  $("#previousPage").disabled = state.page <= 1;
  $("#nextPage").disabled = last >= state.total;
}

async function loadStaff() {
  const params = new URLSearchParams({
    active: "all",
    page: String(state.staffPage),
    pageSize: "50",
    search: state.staffSearch,
  });
  const result = await api(`/api/staff?${params}`);
  state.staff = result.data;
  state.staffTotal = result.pagination.total;
  state.activeStaff = result.stats.active;
  renderStaff();
}

function renderStaff() {
  $("#staffCount").textContent = state.activeStaff;
  const first = state.staffTotal ? (state.staffPage - 1) * 50 + 1 : 0;
  const last = Math.min(state.staffPage * 50, state.staffTotal);
  $("#staffPagination").textContent = `${first}–${last} of ${state.staffTotal} team members`;
  $("#staffPrevious").disabled = state.staffPage <= 1;
  $("#staffNext").disabled = last >= state.staffTotal;
  $("#staffTable").innerHTML = state.staff.length
    ? state.staff.map((person) => `
      <tr>
        <td><div class="patient-cell"><div class="patient-avatar">${escapeHtml(initials(person.name))}</div><div><strong>${escapeHtml(person.name)}</strong><span>${person.appointmentProvider ? "Appointment provider" : "Care team"}</span></div></div></td>
        <td>${escapeHtml(person.title)}</td><td>${escapeHtml(person.department)}</td><td>${escapeHtml(person.email)}</td>
        <td><span class="status ${person.active ? "status-stable" : "status-discharged"}">${person.active ? "Active" : "Inactive"}</span></td>
        <td>${state.roles.includes("admin") ? `<button class="text-button" type="button" data-toggle-staff="${escapeHtml(person.id)}" data-active="${person.active}">${person.active ? "Deactivate" : "Reactivate"}</button>` : ""}</td>
      </tr>`).join("")
    : '<tr><td class="empty-row" colspan="6">No team members have been added.</td></tr>';
}

async function loadAppointments() {
  const today = localDateInZone(new Date(), state.timeZone);
  if (!$("#appointmentFrom").value) $("#appointmentFrom").value = shiftDate(today, -7);
  if (!$("#appointmentTo").value) $("#appointmentTo").value = shiftDate(today, 30);
  const params = new URLSearchParams({
    from: $("#appointmentFrom").value,
    to: $("#appointmentTo").value,
    page: String(state.appointmentPage),
    pageSize: String(state.appointmentPageSize),
    status: state.appointmentStatus,
    search: state.appointmentSearch,
  });
  const result = await api(`/api/appointments?${params}`);
  state.appointments = result.data;
  renderAppointments(result.pagination.total);
}

function statusOptions(current) {
  const transitions = {
    Scheduled: ["Checked-in", "Cancelled"],
    "Checked-in": ["Completed", "Cancelled"],
    Completed: [],
    Cancelled: [],
  };
  if (!transitions[current]?.length) return escapeHtml(current);
  return `<select class="inline-status" data-appointment-status-select>
    <option selected>${escapeHtml(current)}</option>
    ${transitions[current].map((status) => `<option>${escapeHtml(status)}</option>`).join("")}
  </select>`;
}

function renderAppointments(total) {
  $("#appointmentsTable").innerHTML = state.appointments.length
    ? state.appointments.map((appointment) => `
      <tr data-appointment-id="${escapeHtml(appointment.id)}">
        <td><strong>${escapeHtml(formatTime(appointment.startsAt))}</strong></td>
        <td><div class="patient-cell"><div class="patient-avatar">${escapeHtml(initials(appointment.patientName))}</div><div><strong>${escapeHtml(appointment.patientName)}</strong><span>${escapeHtml(appointment.patientMrn)}</span></div></div></td>
        <td>${escapeHtml(appointment.clinicianName)}</td><td>${escapeHtml(appointment.visitType)}</td>
        <td>${escapeHtml(appointment.durationMinutes)} min</td><td>${statusOptions(appointment.status)}</td>
        <td>${appointment.status === "Scheduled" ? `<button class="row-action" type="button" data-edit-appointment="${escapeHtml(appointment.id)}" aria-label="Reschedule appointment for ${escapeHtml(appointment.patientName)}">•••</button>` : ""}</td>
      </tr>`).join("")
    : '<tr><td class="empty-row" colspan="7">No appointments in this date range.</td></tr>';
  const first = total === 0 ? 0 : (state.appointmentPage - 1) * state.appointmentPageSize + 1;
  const last = Math.min(state.appointmentPage * state.appointmentPageSize, total);
  $("#appointmentsPagination").textContent = `${first}–${last} of ${total} appointments`;
  $("#appointmentsPrevious").disabled = state.appointmentPage <= 1;
  $("#appointmentsNext").disabled = last >= total;
}

async function loadReport() {
  const report = await api(`/api/reports/summary?${reportDateParams()}`);
  state.report = report;
  renderCounts("#patientStatusChart", report.patients);
  renderCounts("#appointmentStatusChart", report.appointments);
  const days = report.admissionsByDay;
  const max = Math.max(1, ...days.map((day) => day.count));
  $("#admissionsChart").innerHTML = days.length
    ? days.map((day) => `
      <div class="trend-column" title="${escapeHtml(day.day)}: ${escapeHtml(day.count)} admissions">
        <span>${escapeHtml(day.count)}</span><div style="height:${Math.max(4, Math.round(day.count / max * 110))}px"></div>
        <small>${escapeHtml(new Intl.DateTimeFormat(undefined, { timeZone: "UTC", month: "short", day: "numeric" }).format(new Date(`${day.day}T12:00:00Z`)))}</small>
      </div>`).join("")
    : '<div class="empty-activity">No admissions were recorded in this period.</div>';
}

function renderCounts(selector, counts) {
  const entries = Object.entries(counts);
  const max = Math.max(1, ...entries.map(([, count]) => count));
  $(selector).innerHTML = entries.map(([name, count]) => `
    <div class="chart-row"><div><span>${escapeHtml(name)}</span><strong>${escapeHtml(count)}</strong></div>
      <div class="chart-track"><span style="width:${Math.round(count / max * 100)}%"></span></div></div>`).join("");
}

function setView(view) {
  state.activeView = view;
  const sections = {
    dashboard: "#dashboardView",
    patients: "#patientsView",
    appointments: "#appointmentsView",
    staff: "#staffView",
    reports: "#reportsView",
  };
  for (const [name, selector] of Object.entries(sections)) $(selector).classList.toggle("hidden", name !== view);
  $$(".nav-item[data-view]").forEach((item) => item.classList.toggle("active", item.dataset.view === view));
  $("#sidebar").classList.remove("open");
  if (view === "appointments") loadAppointments().catch(showToast);
  if (view === "staff") loadStaff().catch(showToast);
  if (view === "reports") loadReport().catch(showToast);
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function openModal(id) {
  $(id).hidden = false;
  const input = $(id).querySelector("input:not([type=hidden]), select");
  if (input) setTimeout(() => input.focus(), 30);
}

function openPatientModal(patient = null) {
  const form = $("#patientForm");
  form.reset();
  form.elements.id.value = patient?.id || "";
  $("#modalTitle").textContent = patient ? "Edit patient" : "New patient";
  if (patient) {
    for (const [key, value] of Object.entries(patient)) {
      if (form.elements[key]) form.elements[key].value = value ?? "";
    }
  } else {
    form.elements.admitted.value = localDateInZone(new Date(), state.timeZone);
  }
  openModal("#patientModal");
}

function closeModal(id) {
  $(id).hidden = true;
}

let toastTimer;
function showToast(message) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2800);
}

async function loadPatientOptions(search = "") {
  const result = await api(`/api/patient-options?search=${encodeURIComponent(search)}`);
  const select = $("#appointmentPatient");
  select.innerHTML = '<option value="">Select a patient</option>' + result.data.map((patient) =>
    `<option value="${escapeHtml(patient.id)}">${escapeHtml(patient.name)} · ${escapeHtml(patient.mrn)}</option>`
  ).join("");
}

async function openAppointmentModal(appointment = null) {
  try {
    const [providers] = await Promise.all([
      api("/api/providers"),
      loadPatientOptions(appointment?.patientName || ""),
    ]);
    state.providers = providers.data;
    $("#appointmentClinician").innerHTML = '<option value="">Select a clinician</option>' + state.providers.map((provider) =>
      `<option value="${escapeHtml(provider.id)}">${escapeHtml(provider.name)} · ${escapeHtml(provider.department)}</option>`
    ).join("");
    $("#appointmentTimezoneLabel").textContent = state.timeZone;
    const form = $("#appointmentForm");
    form.reset();
    form.elements.id.value = appointment?.id || "";
    $("#appointmentModalTitle").textContent = appointment ? "Reschedule appointment" : "New appointment";
    $("#saveAppointmentButton").textContent = appointment ? "Save changes" : "Schedule appointment";
    if (appointment) {
      form.elements.patientId.value = appointment.patientId;
      form.elements.clinicianId.value = appointment.clinicianId;
      form.elements.startsAt.value = isoToLocalDateTime(appointment.startsAt, state.timeZone);
      form.elements.durationMinutes.value = String(appointment.durationMinutes);
      form.elements.visitType.value = appointment.visitType;
    } else {
      const tomorrow = shiftDate(localDateInZone(new Date(), state.timeZone), 1);
      form.elements.startsAt.value = `${tomorrow}T09:00`;
    }
    openModal("#appointmentModal");
  } catch (error) {
    showToast(error.message);
  }
}

function savePatient(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  const id = form.get("id");
  const patient = Object.fromEntries([...form.entries()].filter(([key]) => key !== "id"));
  patient.age = Number(patient.age);
  api(id ? `/api/patients/${encodeURIComponent(id)}` : "/api/patients", {
    method: id ? "PATCH" : "POST",
    body: JSON.stringify(patient),
  }).then(async () => {
    closeModal("#patientModal");
    await Promise.all([loadPatients(), loadDashboard()]);
    showToast(id ? "Patient record updated" : "Patient added successfully");
  }).catch((error) => showToast(error.message));
}

async function saveAppointment(event) {
  event.preventDefault();
  const form = new FormData(event.currentTarget);
  try {
    const appointment = {
      patientId: form.get("patientId"),
      clinicianId: form.get("clinicianId"),
      startsAt: localDateTimeToIso(form.get("startsAt"), state.timeZone),
      durationMinutes: Number(form.get("durationMinutes")),
      visitType: form.get("visitType"),
    };
    const id = form.get("id");
    await api(id ? `/api/appointments/${encodeURIComponent(id)}` : "/api/appointments", {
      method: id ? "PATCH" : "POST",
      body: JSON.stringify(appointment),
    });
    closeModal("#appointmentModal");
    await Promise.all([loadAppointments(), loadDashboard()]);
    showToast(id ? "Appointment rescheduled" : "Appointment scheduled");
  } catch (error) {
    showToast(error.message);
  }
}

async function saveStaff(event) {
  event.preventDefault();
  const formElement = event.currentTarget;
  const form = new FormData(formElement);
  const staff = Object.fromEntries(form.entries());
  staff.appointmentProvider = form.has("appointmentProvider");
  try {
    await api("/api/staff", { method: "POST", body: JSON.stringify(staff) });
    closeModal("#staffModal");
    formElement.reset();
    await loadStaff();
    showToast("Staff member added");
  } catch (error) {
    showToast(error.message);
  }
}

function refreshPatients() {
  loadPatients().catch((error) => showToast(error.message));
}

$$(".nav-item[data-view]").forEach((item) => item.addEventListener("click", () => setView(item.dataset.view)));
$$("[data-view-link]").forEach((item) => item.addEventListener("click", () => setView(item.dataset.viewLink)));
$("#addPatientButton").addEventListener("click", () => {
  openPatientModal();
});
$("#newAppointmentButton").addEventListener("click", () => openAppointmentModal());
$("#addStaffButton").addEventListener("click", () => {
  $("#staffForm").reset();
  openModal("#staffModal");
});
$("#patientForm").addEventListener("submit", savePatient);
$("#appointmentForm").addEventListener("submit", saveAppointment);
$("#staffForm").addEventListener("submit", saveStaff);
$("#menuButton").addEventListener("click", () => $("#sidebar").classList.toggle("open"));

$$("[data-close-modal]").forEach((button) => button.addEventListener("click", () => closeModal(`#${button.dataset.closeModal}`)));
$$(".modal-backdrop").forEach((modal) => modal.addEventListener("click", (event) => {
  if (event.target === modal) closeModal(`#${modal.id}`);
}));
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") $$(".modal-backdrop:not([hidden])").forEach((modal) => closeModal(`#${modal.id}`));
});

$("#globalSearch").addEventListener("input", (event) => {
  state.search = event.target.value;
  state.page = 1;
  if (state.activeView !== "patients") setView("patients");
  clearTimeout(window.searchTimer);
  window.searchTimer = setTimeout(refreshPatients, 250);
});
document.addEventListener("click", (event) => {
  const button = event.target.closest("[data-edit-patient]");
  if (!button) return;
  const patient = [...state.patients, ...state.recent].find((item) => item.id === button.dataset.editPatient);
  if (patient) openPatientModal(patient);
});
$("#statusFilters").addEventListener("click", (event) => {
  const button = event.target.closest("[data-status]");
  if (!button) return;
  state.status = button.dataset.status;
  state.page = 1;
  $$("#statusFilters .filter-tab").forEach((tab) => tab.classList.toggle("active", tab === button));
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

$("#appointmentFilters").addEventListener("click", (event) => {
  const button = event.target.closest("[data-appointment-status]");
  if (!button) return;
  state.appointmentStatus = button.dataset.appointmentStatus;
  state.appointmentPage = 1;
  $$("#appointmentFilters .filter-tab").forEach((tab) => tab.classList.toggle("active", tab === button));
  loadAppointments().catch((error) => showToast(error.message));
});
$("#appointmentsPrevious").addEventListener("click", () => {
  if (state.appointmentPage > 1) {
    state.appointmentPage--;
    loadAppointments().catch((error) => showToast(error.message));
  }
});
$("#appointmentsNext").addEventListener("click", () => {
  state.appointmentPage++;
  loadAppointments().catch((error) => showToast(error.message));
});
$("#staffPrevious").addEventListener("click", () => {
  if (state.staffPage > 1) {
    state.staffPage--;
    loadStaff().catch((error) => showToast(error.message));
  }
});
$("#staffNext").addEventListener("click", () => {
  if (state.staffPage * 50 < state.staffTotal) {
    state.staffPage++;
    loadStaff().catch((error) => showToast(error.message));
  }
});
$("#appointmentFrom").addEventListener("change", () => {
  state.appointmentPage = 1;
  loadAppointments().catch((error) => showToast(error.message));
});
$("#appointmentTo").addEventListener("change", () => {
  state.appointmentPage = 1;
  loadAppointments().catch((error) => showToast(error.message));
});
$("#appointmentSearch").addEventListener("input", (event) => {
  state.appointmentSearch = event.target.value;
  state.appointmentPage = 1;
  clearTimeout(window.appointmentSearchTimer);
  window.appointmentSearchTimer = setTimeout(() => loadAppointments().catch((error) => showToast(error.message)), 250);
});
$("#staffSearch").addEventListener("input", (event) => {
  state.staffSearch = event.target.value;
  state.staffPage = 1;
  clearTimeout(window.staffSearchTimer);
  window.staffSearchTimer = setTimeout(() => loadStaff().catch((error) => showToast(error.message)), 250);
});
$("#appointmentsTable").addEventListener("change", async (event) => {
  if (!event.target.matches("[data-appointment-status-select]")) return;
  const row = event.target.closest("tr");
  const id = row.dataset.appointmentId;
  try {
    await api(`/api/appointments/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify({ status: event.target.value }),
    });
    document.addEventListener("click", (event) => {
      const button = event.target.closest("[data-edit-appointment]");
      if (!button) return;
      const appointment = state.appointments.find((item) => item.id === button.dataset.editAppointment);
      if (appointment) openAppointmentModal(appointment);
    });
    await Promise.all([loadAppointments(), loadDashboard()]);
    showToast("Appointment status updated");
  } catch (error) {
    showToast(error.message);
    loadAppointments().catch((loadError) => showToast(loadError.message));
  }
});

let patientSearchTimer;
$("#appointmentPatientSearch").addEventListener("input", (event) => {
  clearTimeout(patientSearchTimer);
  patientSearchTimer = setTimeout(() => loadPatientOptions(event.target.value).catch((error) => showToast(error.message)), 200);
});
$("#staffTable").addEventListener("click", async (event) => {
  const button = event.target.closest("[data-toggle-staff]");
  if (!button) return;
  try {
    await api(`/api/staff/${encodeURIComponent(button.dataset.toggleStaff)}`, {
      method: "PATCH",
      body: JSON.stringify({ active: button.dataset.active !== "true" }),
    });
    await loadStaff();
    showToast(button.dataset.active === "true" ? "Staff member deactivated" : "Staff member reactivated");
  } catch (error) {
    showToast(error.message);
  }
});

$("#runReportButton").addEventListener("click", () => loadReport().catch((error) => showToast(error.message)));
$("#exportReportButton").addEventListener("click", async () => {
  try {
    const response = await fetch(`/api/reports/export?${reportDateParams()}`);
    if (!response.ok) {
      const body = await response.json();
      throw new Error(body.error || "Report export failed");
    }
    const blob = await response.blob();
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = response.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] || "careflow-report.csv";
    link.click();
    URL.revokeObjectURL(link.href);
  } catch (error) {
    showToast(error.message);
  }
});

async function initialize() {
  try {
    const session = await api("/api/session");
    state.roles = session.roles;
    state.timeZone = session.timeZone || "UTC";
    updateDateLabel();
    $("#profileName").textContent = session.name;
    $(".profile .avatar").textContent = initials(session.name);
    $("#profileRole").textContent = session.roles.join(", ") || "Authenticated staff";
    $("#appointmentTimeZone").textContent = state.timeZone;
    $("#appointmentTimezoneLabel").textContent = state.timeZone;
    $("#addPatientButton").classList.toggle("hidden", !session.roles.some((role) => ["admin", "clinician"].includes(role)));
    $("#addStaffButton").classList.toggle("hidden", !session.roles.includes("admin"));
    $("#reportsNav").classList.toggle("hidden", !session.roles.some((role) => ["admin", "clinician"].includes(role)));
    const today = localDateInZone(new Date(), state.timeZone);
    $("#reportFrom").value = shiftDate(today, -29);
    $("#reportTo").value = today;
    await Promise.all([loadPatients(), loadDashboard(), loadStaff()]);
  } catch (error) {
    showToast(error.message);
  }
}

function updateDateLabel() {
  $("#todayLabel").textContent = new Intl.DateTimeFormat(undefined, {
    timeZone: state.timeZone,
    weekday: "long",
    month: "long",
    day: "numeric",
  }).format(new Date());
}

updateDateLabel();
initialize();
