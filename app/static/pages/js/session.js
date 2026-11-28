import { api } from "/static/shared/js/api.js";
import { ui } from "/static/shared/js/messages.js";
import {
  $,
  $$,
  icon,
  escapeHtml,
  openModal,
  closeModal,
  setBusy,
  toast,
  announce,
} from "/static/shared/js/ui.js";
import { forcedState, isMock, withMockParams } from "/static/shared/js/config.js";
import { clockFromSeconds, formatTime, initials } from "/static/shared/js/format.js";
import { renderQr } from "/static/shared/js/qr.js";

const segments = window.location.pathname.split("/").filter(Boolean);
const sessionId = segments[segments.length - 1] || "";
const state = forcedState();

const main = $("#main");
const sessionCard = $("#names-card");
const namesList = $("#names-list");
const modal = $("#close-modal");
const closeForm = $("#close-form");

let live = null;
let challenge = null;
let liveTimer = null;
let challengeSync = null;
let challengeRetry = null;
let codeTicker = null;
let closesTimer = null;
let closeHighlight = null;
let lastCheckinKey = "";
let namesVisible = true;
let firstRender = true;
let stopped = false;
let challengeOk = true;
let liveOk = true;
let lastAttendPath = "";

function setConnection() {
  $("#connection").hidden = challengeOk && liveOk;
}

function stopAll() {
  stopped = true;
  [liveTimer, challengeSync, challengeRetry, codeTicker, closesTimer, closeHighlight].forEach((timer) =>
    window.clearInterval(timer)
  );
  window.clearTimeout(challengeRetry);
}

function paintCode(code) {
  const digits = String(code || "").split("");
  $$("#code-tiles .proj__digit").forEach((node, index) => {
    node.textContent = digits[index] || "—";
  });
  $("#code-tiles").classList.remove("is-stale");
  $("#code-tiles").setAttribute("aria-label", ui.projector.codeAria.replace("{code}", digits.join(" ")));
}

function paintStale() {
  $$("#code-tiles .proj__digit").forEach((node) => {
    node.textContent = "—";
  });
  $("#code-tiles").classList.add("is-stale");
  $("#changes-label").textContent = ui.projector.staleCode;
  $("#code-fill").style.width = "0%";
  $("#code-countdown").classList.remove("is-warning");
}

function startCodeTicker(seconds, rotate) {
  window.clearInterval(codeTicker);
  const total = Math.max(1, Number(rotate) || 30);
  const deadline = Date.now() + Math.max(0, Number(seconds) || 0) * 1000;
  let fired = false;
  const tick = () => {
    if (stopped) return;
    const remaining = Math.max(0, (deadline - Date.now()) / 1000);
    $("#changes-label").textContent = ui.projector.changesIn.replace("{seconds}", String(Math.ceil(remaining)));
    $("#code-fill").style.width = `${Math.max(0, Math.min(100, (remaining / total) * 100))}%`;
    $("#code-countdown").classList.toggle("is-warning", remaining <= 5);
    if (remaining <= 0 && !fired) {
      fired = true;
      window.clearInterval(codeTicker);
      fetchChallenge();
    }
  };
  tick();
  codeTicker = window.setInterval(tick, 250);
}

function renderNames() {
  const checkIns = live?.check_ins || [];
  sessionCard.classList.toggle("is-hidden", !namesVisible);
  sessionCard.querySelector("#names-toggle").textContent = namesVisible ? ui.projector.hideNames : ui.projector.showNames;
  sessionCard.querySelector("#names-toggle").setAttribute("aria-pressed", String(!namesVisible));
  namesList.setAttribute("aria-hidden", String(!namesVisible));
  if (!checkIns.length) {
    namesList.innerHTML = `<p class="proj__names-empty">${ui.projector.waiting}</p>`;
    $("#names-more").hidden = true;
    return;
  }
  const key = `${checkIns[0].name}|${checkIns[0].recorded_at}`;
  const isNew = !firstRender && key !== lastCheckinKey;
  lastCheckinKey = key;
  firstRender = false;
  namesList.innerHTML = checkIns
    .map(
      (person, index) => `
      <div class="proj__name-row${isNew && index === 0 ? " is-fresh" : ""}">
        <span class="avatar avatar--sm avatar--dark" aria-hidden="true">${initials(person.name)}</span>
        <span class="proj__name">${escapeHtml(person.name)}</span>
        <span class="proj__name-time">${formatTime(person.recorded_at)}</span>
      </div>`
    )
    .join("");
  if (isNew) {
    window.clearTimeout(closeHighlight);
    closeHighlight = window.setTimeout(() => {
      namesList.querySelector(".is-fresh")?.classList.remove("is-fresh");
    }, 1500);
  }
  const extra = Math.max(0, (live.checked_in_count || 0) - checkIns.length);
  $("#names-more").hidden = extra === 0;
  $("#names-more").textContent = ui.projector.more.replace("{count}", String(extra));
}

function renderCloses() {
  window.clearInterval(closesTimer);
  if (!live?.expires_at) return;
  const deadline = new Date(live.expires_at).getTime();
  const paint = () => {
    const seconds = Math.max(0, Math.round((deadline - Date.now()) / 1000));
    const clock = $("#closes-clock");
    if (!clock) return;
    clock.textContent = clockFromSeconds(seconds);
    $("#closes-wrap").classList.toggle("is-warning", seconds < 60);
  };
  paint();
  closesTimer = window.setInterval(paint, 1000);
}

function renderLive() {
  if (!live) return;
  if (live.status !== "open") return renderClosed(live);
  $("#course-code").textContent = live.course_code;
  $("#course-title").textContent = live.course_title;
  $("#checked-count").textContent = String(live.checked_in_count);
  $("#of-enrolled").textContent = ui.projector.ofEnrolled.replace("{count}", String(live.enrolled_count));
  const pct = live.enrolled_count ? Math.min(100, (live.checked_in_count / live.enrolled_count) * 100) : 0;
  $("#checked-fill").style.width = `${pct}%`;
  const rejected = $("#rejected-link");
  rejected.hidden = false;
  $("#extend-button").hidden = isMock();
  $("#reopen-button").hidden = true;
  rejected.textContent = ui.projector.rejected.replace("{count}", String(live.rejected_count));
  rejected.href = withMockParams(`/lecturer/report?id=${sessionId}`);
  renderCloses();
  renderNames();

  if (live.attend_path && live.attend_path !== lastAttendPath) {
    lastAttendPath = live.attend_path;
    const full = new URL(live.attend_path, window.location.origin).href;
    $("#attend-url").textContent = full;
    renderQr($("#qr"), full, { label: ui.projector.qrLabel });
  }
}

function renderClosed(data) {
  stopAll();
  live = data;
  $("#main").hidden = true;
  $("#closed").hidden = false;
  $("#connection").hidden = true;
  $("#rejected-link").hidden = true;
  $("#closes-wrap").hidden = true;
  $("#close-button").hidden = true;
  $("#extend-button").hidden = true;
  $("#reopen-button").hidden = isMock();
  $("#closed-count").textContent = String(data.checked_in_count ?? 0);
  $("#closed-of").textContent = ui.projector.closedOf.replace("{count}", String(data.enrolled_count ?? 0));
  $("#report-button").href = withMockParams(`/lecturer/report?id=${sessionId}`);
  $("#dashboard-button").href = withMockParams("/lecturer");
  $("#exit-link").href = withMockParams("/lecturer");
  const exportLink = $("#export-button");
  exportLink.onclick = (event) => {
    if (!isMock()) return;
    event.preventDefault();
    const rows = [["Time", "Student", "Matric number"]];
    (data.check_ins || []).forEach((person) =>
      rows.push([formatTime(person.recorded_at), person.name, person.matric_no])
    );
    const blob = new Blob([rows.map((row) => row.join(",")).join("\n")], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${data.course_code || "session"}-attendance.csv`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 500);
  };
  exportLink.href = `/api/lecturer/sessions/${sessionId}/export.csv`;
  announce(ui.projector.closedTitle);
}

function renderNotFound() {
  stopAll();
  $("#main").innerHTML = `
    <div class="proj__closed" style="grid-column:1 / -1">
      <div class="disc disc--error" aria-hidden="true">
        <span class="disc__ring disc__ring--outer"></span>
        <span class="disc__ring disc__ring--inner"></span>
        <span class="disc__core">${icon("lock", "icon")}</span>
      </div>
      <h1 class="proj__closed-title">${ui.projector.notFoundTitle}</h1>
      <p class="proj__instructions">${ui.projector.notFoundBody}</p>
      <div class="proj__closed-actions">
        <a class="btn btn--secondary" href="${withMockParams("/lecturer")}">${ui.projector.notFoundAction}</a>
      </div>
    </div>`;
  $("#rejected-link").hidden = true;
  $("#closes-wrap").hidden = true;
  $("#close-button").hidden = true;
  $("#extend-button").hidden = true;
  $("#connection").hidden = true;
}

async function fetchLive() {
  if (stopped) return;
  try {
    const data = await api(`/api/lecturer/sessions/${sessionId}/live`);
    liveOk = true;
    setConnection();
    if (data.status !== "open") return renderClosed(data);
    live = data;
    renderLive();
  } catch (error) {
    if (error.code === "SESSION_NOT_FOUND") return renderNotFound();
    liveOk = false;
    setConnection();
  }
}

async function fetchChallenge() {
  if (stopped) return;
  try {
    const data = await api(`/api/lecturer/sessions/${sessionId}/challenge`);
    challenge = data;
    challengeOk = true;
    setConnection();
    paintCode(data.code);
    startCodeTicker(data.seconds_remaining, data.rotate_seconds);
  } catch (error) {
    if (error.code === "SESSION_CLOSED") return fetchLive();
    challengeOk = false;
    setConnection();
    paintStale();
    window.clearTimeout(challengeRetry);
    challengeRetry = window.setTimeout(fetchChallenge, 3000);
  }
}

function openCloseModal() {
  if (!live) return;
  const count = live.checked_in_count || 0;
  $("#close-title").textContent = ui.projector.closeTitle.replace("{code}", live.course_code);
  $("#close-text").textContent = count
    ? ui.projector.closeBody.replace("{count}", String(count))
    : ui.projector.closeBodyZero;
  $("#head-count").value = live.head_count ?? "";
  openModal(modal);
}

$("#extend-button").addEventListener("click", async () => {
  const button = $("#extend-button");
  setBusy(button, true, "Extending…");
  try {
    const summary = await api(`/api/lecturer/sessions/${sessionId}/extend`, {
      method: "POST",
      body: { minutes: 5 },
    });
    if (live) live.expires_at = summary.expires_at;
    renderCloses();
    toast("Session extended by 5 minutes");
  } catch (error) {
    toast(ui.report.errorToast, "error");
  } finally {
    setBusy(button, false);
  }
});

$("#reopen-button").addEventListener("click", async () => {
  const button = $("#reopen-button");
  setBusy(button, true, "Reopening…");
  try {
    await api(`/api/lecturer/sessions/${sessionId}/reopen`, {
      method: "POST",
      body: { minutes: 5 },
    });
    window.location.reload();
  } catch (error) {
    setBusy(button, false);
    toast(ui.report.errorToast, "error");
  }
});

$("#close-button").addEventListener("click", openCloseModal);
$$("[data-close]", modal).forEach((node) =>
  node.addEventListener("click", () => closeModal(modal))
);
$("#names-toggle").addEventListener("click", () => {
  namesVisible = !namesVisible;
  renderNames();
});

closeForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const field = $("#head-count");
  const raw = field.value.trim();
  if (raw !== "" && (Number(raw) < 0 || Number(raw) > 1000 || !Number.isInteger(Number(raw)))) {
    field.setCustomValidity("Enter a number between 0 and 1000.");
    field.reportValidity();
    return;
  }
  field.setCustomValidity("");
  const button = $("#confirm-close");
  setBusy(button, true, ui.projector.closing);
  try {
    const summary = await api(`/api/lecturer/sessions/${sessionId}/close`, {
      method: "POST",
      body: raw === "" ? {} : { head_count: Number(raw) },
    });
    closeModal(modal);
    renderClosed({ ...live, ...summary });
  } catch (error) {
    setBusy(button, false);
    toast(ui.report.errorToast, "error");
  }
});

function showLoading() {
  main.innerHTML = `
    <div class="proj__loading" style="grid-column:1 / -1">
      <div class="skeleton" style="height:16px;width:180px"></div>
      <div style="display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:18px">
        ${Array.from({ length: 4 }, () => '<div class="skeleton" style="height:clamp(140px,30vh,320px);border-radius:22px"></div>').join("")}
      </div>
      <div class="skeleton" style="height:8px;width:58%"></div>
      <div class="skeleton" style="height:80px;width:40%"></div>
    </div>`;
  $("#close-button").disabled = true;
  $("#extend-button").hidden = true;
}

async function boot() {
  if (!/^\d+$/.test(sessionId)) return renderNotFound();
  if (state === "loading") return showLoading();
  try {
    const me = await api("/api/auth/me");
    if (me.role !== "lecturer") {
      window.location.assign(withMockParams("/student"));
      return;
    }
  } catch (error) {
    if (error.status === 401 || error.code === "NOT_SIGNED_IN") {
      window.location.assign(withMockParams(`/login?next=${encodeURIComponent(window.location.pathname)}`));
      return;
    }
  }
  await fetchLive();
  if (stopped) return;
  if (state === "closed" && live) {
    renderClosed(live);
    return;
  }
  await fetchChallenge();
  if (stopped) return;
  liveTimer = window.setInterval(fetchLive, 3000);
  challengeSync = window.setInterval(fetchChallenge, 10000);
  if (state === "modal") openCloseModal();
}

boot();
