import { api, logout } from "/static/shared/js/api.js";
import { ui, reasonMessage } from "/static/shared/js/messages.js";
import {
  $,
  $$,
  icon,
  initMenu,
  announce,
  bannerHtml,
  escapeHtml,
  setBusy,
  startCountdown,
} from "/static/shared/js/ui.js";
import {
  forcedState,
  readStorage,
  withMockParams,
  writeStorage,
  STORAGE,
} from "/static/shared/js/config.js";
import { clockFromSeconds, formatLongDate, formatWhen, greeting, initials } from "/static/shared/js/format.js";

const state = forcedState();
const alertBox = $("#alert");
const courseChoices = $("#course-choices");
const recentList = $("#recent-list");
const startButton = $("#start-button");
const customWrap = $("#custom-wrap");
const customInput = $("#custom-minutes");
const segmented = $$("#duration-segmented [data-minutes]");

let courses = [];
let sessions = [];
let selectedCourseId = Number(readStorage(STORAGE.courseId, 0)) || null;
let durationMode = readStorage(STORAGE.duration, "10");
let openSession = null;
let bannerTimer = null;

initMenu($("#account-button"), $("#account-menu"));
$("#sign-out").addEventListener("click", async () => {
  await logout();
  window.location.assign(withMockParams("/login"));
});

function selectedCourse() {
  return courses.find((course) => course.id === selectedCourseId) || null;
}

function renderCourses() {
  if (!courses.length) {
    courseChoices.innerHTML = `<p class="start-card__empty">${ui.lecturer.noCoursesBody}</p>`;
    startButton.disabled = true;
    return;
  }
  if (!selectedCourse()) selectedCourseId = courses[0].id;
  courseChoices.innerHTML = courses
    .map(
      (course) => `
      <button class="choice choice--dark${course.id === selectedCourseId ? " is-selected" : ""}" type="button"
        data-course="${course.id}" aria-pressed="${course.id === selectedCourseId}">
        <span class="choice__body">
          <span class="choice__code">${escapeHtml(course.code)}</span>
          <span class="choice__title">${escapeHtml(course.title)}</span>
        </span>
        <span class="choice__check">${icon("check", "icon icon--sm")}</span>
      </button>`
    )
    .join("");
  courseChoices.querySelectorAll("[data-course]").forEach((button) => {
    button.addEventListener("click", () => {
      selectedCourseId = Number(button.dataset.course);
      writeStorage(STORAGE.courseId, selectedCourseId);
      renderCourses();
      courseChoices.querySelector(`[data-course="${selectedCourseId}"]`)?.focus();
    });
  });
}

function renderDuration() {
  segmented.forEach((button) => {
    const isCustom = button.dataset.minutes === "custom";
    const active = isCustom ? durationMode === "custom" : durationMode === button.dataset.minutes;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
  const isCustom = durationMode === "custom";
  customWrap.hidden = !isCustom;
  if (isCustom && !customInput.value) customInput.value = "20";
}

segmented.forEach((button) => {
  button.addEventListener("click", () => {
    durationMode = button.dataset.minutes;
    writeStorage(STORAGE.duration, durationMode);
    renderDuration();
    if (durationMode === "custom") customInput.focus();
  });
});

function durationMinutes() {
  if (durationMode === "custom") {
    const value = Number(customInput.value);
    return Number.isFinite(value) ? Math.round(value) : NaN;
  }
  return Number(durationMode);
}

function showAlert(html) {
  alertBox.hidden = false;
  alertBox.innerHTML = html;
}

function renderOpenBanner() {
  const host = $("#open-banner");
  window.clearInterval(bannerTimer);
  if (!openSession) {
    host.innerHTML = "";
    return;
  }
  host.innerHTML = `
    <div class="open-banner">
      <span class="open-banner__dot" aria-hidden="true"></span>
      <span class="open-banner__text" id="open-banner-text">${ui.lecturer.openSession
        .replace("{code}", escapeHtml(openSession.course_code))
        .replace("{time}", clockFromSeconds(0))}</span>
      <a class="btn btn--primary btn--sm" href="${withMockParams(`/lecturer/session/${openSession.id}`)}">${
        ui.lecturer.openProjector
      }</a>
    </div>`;
  const expires = new Date(openSession.expires_at).getTime();
  const paint = () => {
    const label = $("#open-banner-text");
    if (!label) return;
    const seconds = Math.max(0, Math.round((expires - Date.now()) / 1000));
    label.textContent = ui.lecturer.openSession
      .replace("{code}", openSession.course_code)
      .replace("{time}", clockFromSeconds(seconds));
  };
  paint();
  bannerTimer = window.setInterval(paint, 1000);
}

function renderRecent() {
  if (!sessions.length) {
    recentList.innerHTML = `<div class="recent__empty">
      <div class="empty" style="padding:20px 0 12px">
        <div class="empty__disc">${icon("calendar")}</div>
        <h3 class="empty__title">${ui.lecturer.noSessionsTitle}</h3>
        <p class="empty__text">${ui.lecturer.noSessionsBody}</p>
      </div>
    </div>`;
    return;
  }
  const rows = sessions.slice(0, 5)
    .map((session) => {
      const open = session.status === "open";
      const badge = open
        ? `<span class="badge badge--success"><span class="badge__dot"></span>${ui.lecturer.open}</span>`
        : `<span class="badge badge--neutral"><span class="badge__dot"></span>${
            session.status === "expired" ? ui.lecturer.expired : ui.lecturer.closed
          }</span>`;
      const href = open
        ? `/lecturer/session/${session.id}`
        : `/lecturer/report?id=${session.id}`;
      return `
        <a class="session-row${open ? " is-open" : ""}" href="${withMockParams(href)}">
          <span class="session-row__code">${escapeHtml(session.course_code)}</span>
          <span class="session-row__when">${formatWhen(session.started_at)}</span>
          <span class="session-row__count">${session.checked_in_count} of ${session.enrolled_count}</span>
          <span class="session-row__badge">${badge}</span>
        </a>`;
    })
    .join("");
  recentList.innerHTML = rows;
}

function renderStats(stats) {
  $("#stat-sessions").textContent = stats.sessions_this_week;
  $("#stat-average").textContent = `${stats.average_attendance_pct}%`;
  $("#stat-enrolled").textContent = stats.enrolled_total;
}

function renderStartState() {
  if (openSession) {
    startButton.textContent = ui.lecturer.resume;
    startButton.classList.remove("btn--primary");
    startButton.classList.add("btn--secondary", "start-card__cta--resume");
  } else {
    startButton.textContent = ui.lecturer.start;
    startButton.classList.add("btn--primary");
    startButton.classList.remove("btn--secondary", "start-card__cta--resume");
  }
  startButton.disabled = !courses.length;
}

function skeletons() {
  courseChoices.innerHTML = `<div class="skeleton" style="height:46px;border-radius:14px"></div>
    <div class="skeleton" style="height:46px;border-radius:14px"></div>
    <div class="skeleton" style="height:46px;border-radius:14px"></div>`;
  recentList.innerHTML = `<div class="recent__skeleton">
      <div class="skeleton skeleton--line" style="width:100%;height:44px"></div>
      <div class="skeleton skeleton--line" style="width:100%;height:44px"></div>
      <div class="skeleton skeleton--line" style="width:100%;height:44px"></div>
    </div>`;
  $("#stat-sessions").textContent = "—";
  $("#stat-average").textContent = "—";
  $("#stat-enrolled").textContent = "—";
  startButton.disabled = true;
}

startButton.addEventListener("click", async () => {
  if (openSession) {
    window.location.assign(withMockParams(`/lecturer/session/${openSession.id}`));
    return;
  }
  if (!selectedCourse()) {
    showAlert(bannerHtml({ tone: "error", iconName: "alert-circle", body: ui.lecturer.chooseCourse }));
    return;
  }
  const minutes = durationMinutes();
  if (!Number.isFinite(minutes) || minutes < 1 || minutes > 180) {
    showAlert(bannerHtml({ tone: "error", iconName: "alert-circle", body: ui.lecturer.durationError }));
    customInput.focus();
    return;
  }
  alertBox.hidden = true;
  writeStorage(STORAGE.courseId, selectedCourseId);
  setBusy(startButton, true, ui.lecturer.starting);
  try {
    const session = await api("/api/lecturer/sessions", {
      method: "POST",
      body: { course_id: selectedCourseId, duration_minutes: minutes },
    });
    window.location.assign(withMockParams(`/lecturer/session/${session.id}`));
  } catch (error) {
    setBusy(startButton, false);
    renderStartState();
    const message = reasonMessage(error.code);
    showAlert(
      bannerHtml({
        tone: "error",
        iconName: error.code === "SERVER_UNREACHABLE" ? "wifi-off" : message.icon,
        title: error.code === "SERVER_UNREACHABLE" ? ui.lecturer.offlineTitle : message.title,
        body: error.code === "SERVER_UNREACHABLE" ? ui.lecturer.offlineBody : message.body,
      })
    );
  }
});

customInput.addEventListener("input", () => {
  customInput.value = customInput.value.replace(/[^\d]/g, "").slice(0, 3);
});

async function boot() {
  skeletons();
  if (state === "loading") return;
  let me;
  try {
    me = await api("/api/auth/me");
  } catch (error) {
    if (error.status === 401 || error.code === "NOT_SIGNED_IN") {
      window.location.assign(withMockParams("/login?next=%2Flecturer"));
      return;
    }
    showAlert(
      bannerHtml({
        tone: "error",
        iconName: "wifi-off",
        title: ui.lecturer.offlineTitle,
        body: ui.lecturer.offlineBody,
      })
    );
    return;
  }
  if (me.role !== "lecturer") {
    window.location.assign(withMockParams("/student"));
    return;
  }

  $("#account-name").textContent = me.full_name;
  $("#account-avatar").textContent = initials(me.full_name);
  $("#greeting").textContent = ui.lecturer.greeting
    .replace("{greeting}", greeting())
    .replace("{name}", me.full_name);
  $("#today").textContent = formatLongDate(new Date());

  try {
    const [courseData, sessionData, stats] = await Promise.all([
      api("/api/lecturer/courses"),
      api("/api/lecturer/sessions"),
      api("/api/lecturer/dashboard-stats"),
    ]);
    courses = courseData.courses || [];
    sessions = sessionData.sessions || [];
    openSession = sessions.find((session) => session.status === "open") || null;
    renderCourses();
    renderDuration();
    renderStartState();
    renderOpenBanner();
    renderRecent();
    renderStats(stats);
  } catch (error) {
    showAlert(
      bannerHtml({
        tone: "error",
        iconName: "wifi-off",
        title: ui.lecturer.offlineTitle,
        body: ui.lecturer.offlineBody,
      })
    );
    courseChoices.innerHTML = "";
    recentList.innerHTML = "";
  }
}

boot();
