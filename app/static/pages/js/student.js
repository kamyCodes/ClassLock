import { api, logout } from "/static/shared/js/api.js";
import { ui, reasonMessage } from "/static/shared/js/messages.js";
import { $, $$, icon, initMenu, announce, bannerHtml, escapeHtml } from "/static/shared/js/ui.js";
import { forcedState, withMockParams } from "/static/shared/js/config.js";
import { formatWhen, formatLongDate, greeting, initials } from "/static/shared/js/format.js";

const state = forcedState();
const coursesPanel = $("#panel-courses");
const historyPanel = $("#panel-history");
const alertBox = $("#alert");
const tabs = $$("[data-tab]");

let courses = [];
let history = [];

function selectTab(name) {
  tabs.forEach((tab) => {
    const active = tab.dataset.tab === name;
    tab.classList.toggle("is-active", active);
    tab.setAttribute("aria-selected", String(active));
    tab.tabIndex = active ? 0 : -1;
  });
  coursesPanel.hidden = name !== "courses";
  historyPanel.hidden = name !== "history";
}

tabs.forEach((tab) => {
  tab.addEventListener("click", () => selectTab(tab.dataset.tab));
  tab.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const index = tabs.indexOf(tab);
    const next = tabs[(index + (event.key === "ArrowRight" ? 1 : tabs.length - 1)) % tabs.length];
    next.focus();
    selectTab(next.dataset.tab);
  });
});

initMenu($("#account-button"), $("#account-menu"));

$("#sign-out").addEventListener("click", async () => {
  await logout();
  window.location.assign(withMockParams("/login"));
});

function skeletons() {
  const card = `
    <div class="course-card" aria-hidden="true">
      <div class="course-card__body">
        <div class="skeleton" style="height:12px;width:26%"></div>
        <div class="skeleton" style="height:18px;width:74%;margin-top:8px"></div>
        <div class="skeleton" style="height:12px;width:48%;margin-top:8px"></div>
        <div class="skeleton" style="height:6px;width:100%;margin-top:12px"></div>
      </div>
    </div>`;
  coursesPanel.innerHTML = `<div class="stu__skeleton">${card}${card}</div>`;
  historyPanel.innerHTML = `<div class="stu__skeleton">
      <div class="skeleton skeleton--row"></div>
      <div class="skeleton skeleton--row"></div>
      <div class="skeleton skeleton--row"></div>
    </div>`;
}

function courseCard(course) {
  const pct = course.attendance_pct;
  const meta = course.total_sessions
    ? `${course.attended} of ${course.total_sessions} sessions · ${pct}% ${ui.student.attendance}`
    : ui.student.noCourseSessions;
  return `
    <article class="course-card">
      <div class="course-card__body">
        <span class="course-card__code">${escapeHtml(course.code)}</span>
        <h2 class="course-card__title">${escapeHtml(course.title)}</h2>
        <p class="course-card__meta">${meta}</p>
        <div class="meter" role="img" aria-label="${pct ?? 0}% ${ui.student.attendance}">
          <span style="width:${Math.max(0, Math.min(100, pct ?? 0))}%"></span>
        </div>
      </div>
    </article>`;
}

function renderCourses() {
  if (!courses.length) {
    coursesPanel.innerHTML = `
      <div class="empty">
        <div class="empty__disc">${icon("book")}</div>
        <h2 class="empty__title">${ui.student.emptyCoursesTitle}</h2>
        <p class="empty__text">${ui.student.emptyCoursesBody}</p>
      </div>`;
    return;
  }
  coursesPanel.innerHTML = `
    <p class="stu__section-title">${ui.student.thisTerm}</p>
    ${courses.map(courseCard).join("")}`;
}

function historyRow(record) {
  return `
    <div class="history-row">
      <span class="history-row__icon" aria-hidden="true">${icon("check", "icon icon--sm")}</span>
      <div class="history-row__body">
        <div class="history-row__title">${escapeHtml(record.course_code)} · ${escapeHtml(record.course_title)}</div>
        <div class="history-row__meta">${
          record.method === "manual" ? "Marked present by your lecturer" : "Checked in on the classroom network"
        }</div>
      </div>
      <div class="history-row__when">
        <strong>${formatWhen(record.recorded_at).split(",")[0]}</strong>
        <span>${formatWhen(record.recorded_at).split(",").slice(1).join(",").trim()}</span>
      </div>
    </div>`;
}

function renderHistory() {
  if (!history.length) {
    historyPanel.innerHTML = `
      <div class="empty">
        <div class="empty__disc">${icon("calendar")}</div>
        <h2 class="empty__title">${ui.student.emptyHistoryTitle}</h2>
        <p class="empty__text">${ui.student.emptyHistoryBody}</p>
      </div>
      <div class="how">
        <h2 class="how__title">${ui.student.howItWorks}</h2>
        ${[
          [ui.student.step1Title, ui.student.step1Body],
          [ui.student.step2Title, ui.student.step2Body],
          [ui.student.step3Title, ui.student.step3Body],
        ]
          .map(
            ([title, body], index) => `
          <div class="how__step">
            <span class="how__num" aria-hidden="true">${index + 1}</span>
            <div>
              <div class="how__step-title">${title}</div>
              <div class="how__step-body">${body}</div>
            </div>
          </div>`
          )
          .join("")}
      </div>`;
    return;
  }
  historyPanel.innerHTML = `<div class="history-list">${history.map(historyRow).join("")}</div>`;
}

function renderError() {
  const message = reasonMessage("SERVER_UNREACHABLE");
  alertBox.hidden = false;
  alertBox.innerHTML = `${bannerHtml({
    tone: "error",
    iconName: "wifi-off",
    title: ui.student.errorTitle,
    body: ui.student.errorBody,
  })}<div style="margin-top:12px"><button class="btn btn--secondary btn--sm" id="retry" type="button">${
    ui.common.retry
  }</button></div>`;
  $("#retry")?.addEventListener("click", () => boot());
  coursesPanel.innerHTML = "";
  historyPanel.innerHTML = "";
}

async function boot() {
  alertBox.hidden = true;
  const card = $("#greeting");
  card.style.opacity = "1";
  if (state === "loading") {
    skeletons();
    selectTab("courses");
    return;
  }
  if (state === "empty-history") selectTab("history");
  else selectTab("courses");
  skeletons();

  let me;
  try {
    me = await api("/api/auth/me");
  } catch (error) {
    if (error.status === 401 || error.code === "NOT_SIGNED_IN") {
      window.location.assign(withMockParams(`/login?next=${encodeURIComponent("/student")}`));
      return;
    }
    renderError();
    return;
  }
  if (me.role !== "student") {
    window.location.assign(withMockParams("/lecturer"));
    return;
  }

  $("#account-first-name").textContent = me.first_name;
  $("#account-avatar").textContent = initials(me.full_name);
  $("#menu-name").textContent = me.full_name;
  $("#menu-matric").textContent = me.matric_no || "";
  $("#greeting-text").textContent = ui.student.greeting
    .replace("{greeting}", greeting())
    .replace("{name}", me.first_name);
  $("#today").textContent = formatLongDate(new Date());

  try {
    const [courseData, historyData] = await Promise.all([
      api("/api/student/courses"),
      api("/api/student/history"),
    ]);
    courses = courseData.courses || [];
    history = historyData.records || [];
    renderCourses();
    renderHistory();
    if (state === "empty-history") selectTab("history");
    announce(`${courses.length} ${courses.length === 1 ? "course" : "courses"}.`);
  } catch (error) {
    renderError();
  }
}

boot();
