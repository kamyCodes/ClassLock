import { api } from "/static/shared/js/api.js";
import { ui, reasonMessage, reasonLabel } from "/static/shared/js/messages.js";
import {
  $,
  $$,
  icon,
  escapeHtml,
  bannerHtml,
  openModal,
  closeModal,
  setBusy,
  toast,
  announce,
} from "/static/shared/js/ui.js";
import { forcedState, isMock, params, withMockParams } from "/static/shared/js/config.js";
import { formatLongDate, formatTime } from "/static/shared/js/format.js";

const state = forcedState();
const sessionId = params().get("id") || "";
const host = $("#report-body");
const modal = $("#mark-modal");
const removeModal = $("#remove-modal");
let removeTarget = null;

let report = null;
let activeTab = "checked";
let search = "";
let reasonFilter = "";
let roster = [];
let selectedStudent = null;
let listIndex = -1;

$("#back-link").href = withMockParams("/lecturer");
$$("[data-close]", modal).forEach((node) => node.addEventListener("click", () => closeModal(modal)));
$$("[data-remove-close]", removeModal).forEach((node) =>
  node.addEventListener("click", () => closeModal(removeModal))
);

function filtered(data) {
  const needle = search.trim().toLowerCase();
  return data.filter(
    (row) =>
      !needle ||
      String(row.name || "").toLowerCase().includes(needle) ||
      String(row.matric_no || "").toLowerCase().includes(needle)
  );
}

function renderShell() {
  const closed = report.status === "closed";
  host.innerHTML = `
    <header class="report__head">
      <div>
        <div class="report__title-row">
          <h1 class="report__title">${escapeHtml(report.course_code)} · ${escapeHtml(report.course_title)}</h1>
          <span class="badge ${closed ? "badge--neutral" : "badge--success"}">
            <span class="badge__dot"></span>${closed ? ui.report.closed : ui.report.open}
          </span>
        </div>
        <p class="report__meta">${formatLongDate(report.started_at)} · ${formatTime(report.started_at)}</p>
      </div>
      <div class="report__head-actions">
        <button class="btn btn--ghost report__print" id="print-button" type="button" aria-label="${ui.report.print}" title="${ui.report.print}">
          ${icon("download", "icon icon--sm")}<span class="visually-hidden">${ui.report.print}</span>
        </button>
        <button class="btn btn--secondary" id="mark-button" type="button">
          ${icon("plus", "icon icon--sm")}${ui.report.markSomeone}
        </button>
        <a class="btn btn--primary" id="export-button" href="/api/lecturer/sessions/${report.id}/export.csv" download>
          ${icon("download", "icon icon--sm")}${ui.report.export}
        </a>
      </div>
    </header>
    <div class="report__banner" id="head-banner"></div>
    <section class="metric-band" aria-label="Session summary">
      <div class="metric-band__ring-wrap">
        <div class="ring" style="--pct:${report.attendance_pct}" role="img" aria-label="${ui.report.attendanceRing}: ${report.attendance_pct}%">
          <span class="ring__label">${report.attendance_pct}%</span>
        </div>
        <div>
          <div class="metric-band__label">${ui.report.checkedIn}</div>
          <div class="metric-band__value">${report.checked_in_count}<small>${
            ui.report.ofEnrolled.replace("{count}", String(report.enrolled_count))
          }</small></div>
        </div>
      </div>
      <div class="metric-band__cell">
        <span class="metric-band__label">${ui.report.rejectedAttempts}</span>
        <span class="metric-band__value">${report.rejected_count}</span>
      </div>
      <div class="metric-band__cell">
        <span class="metric-band__label">${ui.report.manualMarks}</span>
        <span class="metric-band__value">${report.manual_count}</span>
      </div>
    </section>
    <div class="report__tabs-row">
      <div class="tabs" role="tablist" aria-label="Report views">
        <button class="tab" type="button" role="tab" data-tab="checked" aria-selected="true" id="tab-checked">
          ${ui.report.checkedIn}
        </button>
        <button class="tab" type="button" role="tab" data-tab="rejected" aria-selected="false" id="tab-rejected">
          ${ui.report.rejectedTab}
          <span class="tab__count">${report.rejected_count}</span>
        </button>
      </div>
    </div>
    <div class="report__toolbar">
      <div class="input-group report__search">
        ${icon("search")}
        <label class="visually-hidden" for="report-search">${ui.report.search}</label>
        <input class="input" id="report-search" type="search" placeholder="${ui.report.search}" value="${escapeHtml(search)}" />
      </div>
      <div class="report__chips" id="reason-chips"></div>
    </div>
    <div id="table-host" aria-live="polite"></div>
    <div id="insights-host"></div>`;

  $("#print-button").addEventListener("click", () => window.print());
  $("#mark-button").addEventListener("click", openMarkModal);
  $("#report-search").addEventListener("input", (event) => {
    search = event.target.value;
    renderTable();
  });
  $$("[data-tab]").forEach((tab) => tab.addEventListener("click", () => selectTab(tab.dataset.tab)));
  const exportButton = $("#export-button");
  if (isMock()) {
    exportButton.addEventListener("click", (event) => {
      event.preventDefault();
      const rows = [["Time", "Student", "Matric number", "Method", "Note"]];
      report.checked_in.forEach((row) =>
        rows.push([formatTime(row.recorded_at), row.name, row.matric_no, row.method, row.reason || ""])
      );
      const blob = new Blob([rows.map((row) => row.join(",")).join("\n")], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${report.course_code}-attendance.csv`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 500);
    });
  }
  renderHeadBanner();
  renderChips();
  renderTable();
  renderInsights();
}

function renderHeadBanner() {
  const edge = $("#head-banner");
  if (report.head_count === null || report.head_count === undefined) {
    edge.innerHTML = "";
    return;
  }
  const head = Number(report.head_count);
  const checked = report.checked_in_count;
  if (head === checked) {
    edge.innerHTML = "";
    return;
  }
  const diff = Math.abs(head - checked);
  const more = checked > head;
  edge.innerHTML = bannerHtml({
    tone: more ? "warning" : "info",
    iconName: more ? "alert-triangle" : "users",
    title: more ? ui.report.headCountHighTitle : ui.report.headCountLowTitle,
    body: (more ? ui.report.headCountHighBody : ui.report.headCountLowBody)
      .replace("{head}", String(head))
      .replace("{checked}", String(checked))
      .replace("{diff}", String(diff)),
  });
}

function renderChips() {
  const chipHost = $("#reason-chips");
  if (!chipHost) return;
  if (activeTab !== "rejected") {
    chipHost.innerHTML = "";
    return;
  }
  const counts = new Map();
  report.rejected.forEach((row) => counts.set(row.reason, (counts.get(row.reason) || 0) + 1));
  const chips = [
    `<button class="chip${reasonFilter === "" ? " is-active" : ""}" type="button" data-reason="" aria-pressed="${
      reasonFilter === ""
    }">${ui.report.allReasons}</button>`,
    ...Array.from(counts.entries()).map(
      ([code, count]) =>
        `<button class="chip${reasonFilter === code ? " is-active" : ""}" type="button" data-reason="${escapeHtml(
          code
        )}" aria-pressed="${reasonFilter === code}">${escapeHtml(reasonLabel(code))}<span class="chip__count">${count}</span></button>`
    ),
  ];
  chipHost.innerHTML = chips.join("");
  chipHost.querySelectorAll("[data-reason]").forEach((chip) =>
    chip.addEventListener("click", () => {
      reasonFilter = chip.dataset.reason;
      renderChips();
      renderTable();
    })
  );
}

function selectTab(name) {
  activeTab = name;
  reasonFilter = "";
  $$("[data-tab]").forEach((tab) => tab.setAttribute("aria-selected", String(tab.dataset.tab === name)));
  renderChips();
  renderTable();
}

function emptyBlock(title, body) {
  return `<div class="report__empty">
    <div class="empty">
      <div class="empty__disc">${icon(activeTab === "rejected" ? "shield-check" : "users")}</div>
      <h2 class="empty__title">${title}</h2>
      <p class="empty__text">${body}</p>
    </div>
  </div>`;
}

function renderTable() {
  const tableHost = $("#table-host");
  if (!tableHost) return;
  const isRejected = activeTab === "rejected";
  const rows = isRejected
    ? filtered(report.rejected).filter((row) => !reasonFilter || row.reason === reasonFilter)
    : filtered(report.checked_in);

  if (!rows.length) {
    const searching = Boolean(search.trim() || reasonFilter);
    tableHost.innerHTML = searching
      ? emptyBlock(ui.report.emptySearchTitle, ui.report.emptySearchBody)
      : isRejected
      ? emptyBlock(ui.report.emptyRejectedTitle, ui.report.emptyRejectedBody)
      : emptyBlock(ui.report.emptyCheckedTitle, ui.report.emptyCheckedBody);
    return;
  }

  if (isRejected) {
    tableHost.innerHTML = `
      <div class="table-wrap">
        <table class="table table--stacked">
          <thead><tr><th>${ui.report.time}</th><th>${ui.report.student}</th><th>${ui.report.ip}</th><th>${ui.report.reason}</th></tr></thead>
          <tbody>${rows
            .map(
              (row) => `
            <tr>
              <td data-label="${ui.report.time}">${formatTime(row.created_at)}</td>
              <td data-label="${ui.report.student}">${
                row.name
                  ? `<span class="table__name">${escapeHtml(row.name)}</span><div class="table__mono">${escapeHtml(
                      row.matric_no || ""
                    )}</div>`
                  : `<span class="table__muted">${ui.report.notSignedIn}</span>`
              }</td>
              <td data-label="${ui.report.ip}" class="table__mono">${escapeHtml(row.ip || "—")}</td>
              <td data-label="${ui.report.reason}">
                <span class="report__reason ${
                  row.reason === "WRONG_CHALLENGE" ? "report__reason--warning" : "report__reason--error"
                }">
                  ${icon(row.reason === "WRONG_CHALLENGE" ? "alert-triangle" : "x-circle", "icon icon--sm")}
                  ${escapeHtml(reasonLabel(row.reason))}
                </span>
                ${row.code_attempted ? `<span class="report__code">${escapeHtml(row.code_attempted)}</span>` : ""}
              </td>
            </tr>`
            )
            .join("")}</tbody>
        </table>
      </div>`;
    return;
  }

  tableHost.innerHTML = `
    <div class="table-wrap">
      <table class="table table--stacked">
        <thead><tr><th>${ui.report.time}</th><th>${ui.report.student}</th><th>Matric number</th><th>Method</th><th class="report__actions-col"></th></tr></thead>
        <tbody>${rows
          .map(
            (row) => `
          <tr>
            <td data-label="${ui.report.time}">${formatTime(row.recorded_at)}</td>
            <td data-label="${ui.report.student}"><span class="table__name">${escapeHtml(row.name)}</span></td>
            <td data-label="Matric number" class="table__mono">${escapeHtml(row.matric_no)}</td>
            <td data-label="Method">${
              row.method === "manual"
                ? `<span class="badge badge--warning"><span class="badge__dot"></span>${ui.report.manual}</span>
                   <div class="table__muted" style="font-size:12px">${escapeHtml(row.reason || "")}</div>`
                : `<span class="badge badge--success"><span class="badge__dot"></span>${ui.report.checkedInTag}</span>`
            }</td>
            <td class="report__actions-col">${
              isMock()
                ? ""
                : `<button class="btn btn--ghost btn--sm row-remove" type="button" data-student="${row.student_id}" data-name="${escapeHtml(row.name)}">${ui.report.remove}</button>`
            }</td>
          </tr>`
          )
          .join("")}</tbody>
      </table>
    </div>`;
  tableHost.querySelectorAll(".row-remove").forEach((button) =>
    button.addEventListener("click", () => openRemoveModal(button.dataset.student, button.dataset.name))
  );
}

function renderInsights() {
  const host = $("#insights-host");
  if (!host) return;
  if (!report.insights) {
    host.innerHTML = "";
    return;
  }
  const insights = report.insights || {};
  const trend = insights.trend || [];
  const atRisk = insights.at_risk || [];
  const integrity = insights.integrity || {};
  const events = report.events || [];
  const signals = [];
  (integrity.clusters || []).forEach((cluster) => {
    if (cluster.check_ins >= 3)
      signals.push(ui.report.integrityCluster.replace("{count}", String(cluster.check_ins)));
  });
  if ((integrity.burst_check_ins || 0) >= 8)
    signals.push(ui.report.integrityBurst.replace("{count}", String(integrity.burst_check_ins)));
  host.innerHTML = `
    <section class="report__insights" aria-labelledby="insights-title">
      <div class="report__insights-head">
        <h2 id="insights-title">${ui.report.courseTrend}</h2>
        <span class="table__muted">${ui.report.trendSessions.replace("{count}", String(insights.sessions || 0))}</span>
      </div>
      <div class="trend">${trend
        .slice(-8)
        .map(
          (item) => `<div class="trend__row">
            <span class="trend__date">${formatTime(item.started_at)} · ${escapeHtml(formatLongDate(item.started_at).split(" ").slice(0, 3).join(" "))}</span>
            <span class="trend__track"><span class="trend__fill" style="width:${item.attendance_pct}%"></span></span>
            <span class="trend__value">${item.attendance_pct}%</span>
          </div>`
        )
        .join("") || `<p class="table__muted">${ui.report.historyEmpty}</p>`}</div>
      <div class="report__split">
        <div>
          <h3>${ui.report.atRisk}</h3>
          ${atRisk.length
            ? `<ul class="risk-list">${atRisk
                .map(
                  (person) => `<li><span><strong>${escapeHtml(person.name)}</strong> <span class="table__muted">${escapeHtml(person.matric_no)}</span></span><span class="table__mono">${person.rate}%</span></li>`
                )
                .join("")}</ul>`
            : `<p class="table__muted">${ui.report.noAtRisk}</p>`}
        </div>
        <div>
          <h3>${ui.report.integrity}</h3>
          ${signals.length ? `<ul class="signal-list">${signals.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}</ul>` : `<p class="table__muted">${ui.report.noSignals}</p>`}
        </div>
      </div>
      <details class="report__history">
        <summary>${ui.report.history}</summary>
        ${events.length
          ? `<ul class="history-list">${events
              .map(
                (event) => `<li><span class="table__mono">${formatTime(event.created_at)}</span> <strong>${escapeHtml(event.action)}</strong> ${escapeHtml(event.detail || "")} <span class="table__muted">${escapeHtml(event.actor || "")}</span></li>`
              )
              .join("")}</ul>`
          : `<p class="table__muted">${ui.report.historyEmpty}</p>`}
      </details>
    </section>`;
}

/* --- Corrections --------------------------------------------------------- */
function openRemoveModal(studentId, name) {
  if (!studentId) return;
  removeTarget = { studentId, name };
  $("#remove-reason").value = "";
  $("#remove-error").hidden = true;
  $("#remove-title").textContent = ui.report.removeTitle;
  openModal(removeModal);
}

$("#remove-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!removeTarget) return;
  const reason = $("#remove-reason").value.trim();
  if (!reason) {
    $("#remove-error").hidden = false;
    $("#remove-error").textContent = ui.report.reasonHint;
    return;
  }
  const button = $("#remove-submit");
  setBusy(button, true, "Removing…");
  try {
    await api(`/api/lecturer/sessions/${report.id}/attendance/${removeTarget.studentId}`, {
      method: "DELETE",
      body: { reason },
    });
    closeModal(removeModal);
    toast(ui.report.removeToast.replace("{name}", removeTarget.name));
    await loadReport();
  } catch (error) {
    setBusy(button, false);
    toast(ui.report.errorToast, "error");
  }
});

/* --- Manual mark --------------------------------------------------------- */
function resetModal() {
  selectedStudent = null;
  roster = [];
  listIndex = -1;
  $("#student-search").value = "";
  $("#reason").value = "";
  $("#student-list").hidden = true;
  $("#student-error").hidden = true;
  $("#reason-error").hidden = true;
  $("#student-field").classList.remove("has-error");
  $("#reason-field").classList.remove("has-error");
}

function optionLabel(person) {
  if (!person.student_id) return "Not registered yet";
  return person.checked_in ? ui.report.alreadyMarked : "";
}

function renderOptions(query = "") {
  const list = $("#student-list");
  const needle = query.trim().toLowerCase();
  const matches = roster
    .filter(
      (person) =>
        !needle ||
        person.name.toLowerCase().includes(needle) ||
        person.matric_no.toLowerCase().includes(needle)
    )
    .slice(0, 40);
  list.innerHTML = matches.length
    ? matches
        .map((person, index) => {
          const disabled = Boolean(person.checked_in) || !person.student_id;
          return `<li class="combobox__option" role="option" aria-selected="${index === listIndex}"
              aria-disabled="${disabled}" data-index="${index}" data-matric="${escapeHtml(person.matric_no)}">
              <span>${escapeHtml(person.name)}</span>
              <span class="meta">${escapeHtml(person.matric_no)}${
                optionLabel(person) ? ` · ${optionLabel(person)}` : ""
              }</span>
            </li>`;
        })
        .join("")
    : `<li class="combobox__empty">${ui.report.noStudents}</li>`;
  list.hidden = false;
  $("#student-search").setAttribute("aria-expanded", "true");
  list.querySelectorAll("[data-index]").forEach((node) => {
    node.addEventListener("mousedown", (event) => {
      event.preventDefault();
      choose(roster.indexOf(matches[Number(node.dataset.index)]));
    });
  });
  return matches;
}

function choose(index) {
  if (index < 0 || index >= roster.length) return;
  const person = roster[index];
  if (person.checked_in) {
    $("#student-error").hidden = false;
    $("#student-error").textContent = ui.report.alreadyMarked;
    return;
  }
  if (!person.student_id) {
    $("#student-error").hidden = false;
    $("#student-error").textContent = ui.report.notSignedIn;
    return;
  }
  selectedStudent = person;
  $("#student-search").value = `${person.name} · ${person.matric_no}`;
  $("#student-list").hidden = true;
  $("#student-search").setAttribute("aria-expanded", "false");
  $("#student-error").hidden = true;
  $("#student-field").classList.remove("has-error");
}

async function openMarkModal() {
  resetModal();
  openModal(modal);
  try {
    const data = await api(`/api/lecturer/sessions/${report.id}/roster`);
    roster = data.students || [];
  } catch {
    roster = [];
  }
}

$("#student-search").addEventListener("focus", () => renderOptions($("#student-search").value));
$("#student-search").addEventListener("input", () => {
  selectedStudent = null;
  renderOptions($("#student-search").value);
});
$("#student-search").addEventListener("keydown", (event) => {
  const items = $$("#student-list [data-index]");
  if (event.key === "Escape") {
    $("#student-list").hidden = true;
    return;
  }
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  listIndex = (listIndex + (event.key === "ArrowDown" ? 1 : items.length - 1)) % Math.max(1, items.length);
  items.forEach((item, index) => item.setAttribute("aria-selected", String(index === listIndex)));
});

$("#mark-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  let valid = true;
  if (!selectedStudent) {
    valid = false;
    $("#student-field").classList.add("has-error");
    $("#student-error").hidden = false;
    $("#student-error").textContent = ui.report.studentHint;
  }
  const reason = $("#reason").value.trim();
  if (!reason) {
    valid = false;
    $("#reason-field").classList.add("has-error");
    $("#reason-error").hidden = false;
    $("#reason-error").textContent = ui.report.reasonHint;
  }
  if (!valid) return;

  const button = $("#mark-submit");
  setBusy(button, true, ui.report.saving);
  try {
    await api(`/api/lecturer/sessions/${report.id}/attendance`, {
      method: "POST",
      body: { student_id: selectedStudent.student_id, reason },
    });
    closeModal(modal);
    toast(ui.report.markToast.replace("{name}", selectedStudent.name));
    await loadReport();
  } catch (error) {
    setBusy(button, false);
    if (error.code === "ALREADY_RECORDED") {
      $("#student-error").hidden = false;
      $("#student-error").textContent = ui.report.alreadyMarked;
    } else {
      toast(ui.report.errorToast, "error");
    }
  }
});

/* --- Boot ---------------------------------------------------------------- */
function renderNotFound(error) {
  host.innerHTML = `
    <div class="report__empty">
      <div class="empty">
        <div class="empty__disc">${icon("lock")}</div>
        <h2 class="empty__title">${ui.report.notFoundTitle}</h2>
        <p class="empty__text">${ui.report.notFoundBody}</p>
        <a class="btn btn--secondary" href="${withMockParams("/lecturer")}">${ui.report.notFoundAction}</a>
      </div>
    </div>`;
  announce(ui.report.notFoundTitle);
}

function renderLoading() {
  host.innerHTML = `
    <div class="stack" aria-busy="true">
      <div class="skeleton" style="height:32px;width:44%"></div>
      <div class="skeleton" style="height:14px;width:24%"></div>
      <div class="skeleton" style="height:140px;border-radius:18px;margin-top:12px"></div>
      <div class="skeleton" style="height:44px;border-radius:12px;margin-top:8px"></div>
      <div class="skeleton" style="height:300px;border-radius:18px"></div>
    </div>`;
}

async function loadReport() {
  const data = await api(`/api/lecturer/sessions/${encodeURIComponent(report.id)}/report`);
  report = data;
  renderShell();
  renderChips();
  renderTable();
  renderInsights();
}

async function boot() {
  if (state === "loading") return renderLoading();
  try {
    const me = await api("/api/auth/me");
    if (me.role !== "lecturer") {
      window.location.assign(withMockParams("/student"));
      return;
    }
  } catch (error) {
    if (error.status === 401 || error.code === "NOT_SIGNED_IN") {
      window.location.assign(withMockParams(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`));
      return;
    }
    renderNotFound(error);
    return;
  }
  if (!sessionId) return renderNotFound();
  try {
    report = await api(`/api/lecturer/sessions/${encodeURIComponent(sessionId)}/report`);
  } catch (error) {
    return renderNotFound(error);
  }
  if (state === "rejected-empty") report.rejected = [];
  renderShell();
  renderChips();
  renderTable();
  renderInsights();
  if (state === "rejected") selectTab("rejected");
  if (state === "manual") openMarkModal();
  if (state === "empty") {
    report.checked_in = [];
    report.rejected = [];
    renderTable();
  }
}

boot();
