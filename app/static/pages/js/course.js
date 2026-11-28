import { api, logout } from "/static/shared/js/api.js";
import { ui, reasonMessage } from "/static/shared/js/messages.js";
import {
  $,
  initMenu,
  bannerHtml,
  announce,
  escapeHtml,
  setBusy,
  icon,
} from "/static/shared/js/ui.js";
import { forcedState, params, withMockParams } from "/static/shared/js/config.js";
import { initials } from "/static/shared/js/format.js";

const state = forcedState();
const alertBox = $("#alert");
const dropzone = $("#dropzone");
const fileInput = $("#file-input");
const chosenBox = $("#chosen");
const resultBox = $("#result");
const templateButton = $("#template-button");

let courses = [];
let course = null;
let selectedFile = null;
let fileText = "";

initMenu($("#account-button"), $("#account-menu"));
$("#sign-out").addEventListener("click", async () => {
  await logout();
  window.location.assign(withMockParams("/login"));
});

function showAlert(html) {
  alertBox.hidden = false;
  alertBox.innerHTML = html;
}

function countRows(text) {
  const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "");
  if (!lines.length) return 0;
  const first = lines[0].toLowerCase();
  const hasHeader = first.includes("matric") || first.includes("name");
  return Math.max(0, lines.length - (hasHeader ? 1 : 0));
}

function renderChosen() {
  if (!selectedFile) {
    chosenBox.hidden = true;
    chosenBox.innerHTML = "";
    dropzone.hidden = false;
    return;
  }
  const rows = countRows(fileText);
  dropzone.hidden = true;
  chosenBox.hidden = false;
  chosenBox.innerHTML = `
    <div class="chosen">
      <div class="chosen__file">
        <span class="chosen__icon">${icon("file-text")}</span>
        <div>
          <div class="chosen__name">${escapeHtml(selectedFile.name)}</div>
          <div class="chosen__meta">${ui.course.rowsParsed.replace("{count}", String(rows))}</div>
        </div>
      </div>
      <div class="chosen__actions">
        <button class="btn btn--primary" id="upload-button" type="button">${ui.course.upload}</button>
        <button class="btn btn--ghost" id="clear-button" type="button">${ui.course.removeFile}</button>
      </div>
    </div>`;
  $("#upload-button").addEventListener("click", upload);
  $("#clear-button").addEventListener("click", () => {
    selectedFile = null;
    fileText = "";
    fileInput.value = "";
    renderChosen();
  });
}

function renderResult(payload) {
  dropzone.hidden = true;
  chosenBox.hidden = true;
  resultBox.hidden = false;
  const problems = payload.problems || [];
  resultBox.innerHTML = `
    <div class="result">
      <div class="result__head">
        <span class="result__disc">${icon("check", "icon icon--sm")}</span>
        <div>
          <div class="result__title">${ui.course.resultTitle}</div>
          <div class="chosen__meta">${course ? escapeHtml(course.code) : ""}</div>
        </div>
      </div>
      <div class="result__stats">
        <div class="result__stat">
          <span class="result__stat-label">${ui.course.added.replace("{count}", "")}</span>
          <span class="result__stat-value">${payload.added ?? 0}</span>
        </div>
        <div class="result__stat">
          <span class="result__stat-label">${ui.course.already.replace("{count}", "")}</span>
          <span class="result__stat-value">${payload.already_enrolled ?? 0}</span>
        </div>
        <div class="result__stat">
          <span class="result__stat-label">${ui.course.problems.replace("{count}", "")}</span>
          <span class="result__stat-value">${problems.length}</span>
        </div>
      </div>
      ${
        problems.length
          ? `<div class="result__problems">${problems
              .map(
                (problem) => `
            <div class="result__problem">
              <span class="result__line">${ui.course.line.replace("{line}", String(problem.line))}</span>
              <span>${escapeHtml(problem.reason)}</span>
            </div>`
              )
              .join("")}</div>`
          : `<p class="chosen__meta">${ui.course.problemEmpty}</p>`
      }
      <div class="chosen__actions">
        <button class="btn btn--secondary btn--sm" id="another" type="button">${ui.course.removeFile}</button>
      </div>
    </div>`;
  $("#another").addEventListener("click", () => {
    selectedFile = null;
    fileText = "";
    fileInput.value = "";
    resultBox.hidden = true;
    renderChosen();
    dropzone.focus();
  });
  announce(ui.course.resultTitle);
}

async function upload() {
  if (!course || !selectedFile) return;
  const button = $("#upload-button");
  setBusy(button, true, ui.course.uploading);
  try {
    const payload = await api(`/api/lecturer/courses/${course.id}/enroll-csv`, {
      method: "POST",
      body: { content: fileText },
    });
    renderResult(payload);
    const refreshed = await api("/api/lecturer/courses");
    courses = refreshed.courses || courses;
    course = courses.find((item) => item.id === course.id) || course;
    paintCourse();
  } catch (error) {
    setBusy(button, false);
    showAlert(
      bannerHtml({
        tone: "error",
        iconName: "alert-circle",
        title: ui.course.errorTitle,
        body: ui.course.errorBody,
      })
    );
  }
}

function acceptFile(file) {
  if (!file) return;
  resultBox.hidden = true;
  const isCsv = file.name.toLowerCase().endsWith(".csv") || file.type === "text/csv";
  if (!isCsv) {
    showAlert(
      bannerHtml({ tone: "error", iconName: "alert-circle", title: ui.course.errorTitle, body: ui.course.errorBody })
    );
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    fileText = String(reader.result || "");
    if (!countRows(fileText)) {
      showAlert(
        bannerHtml({ tone: "error", iconName: "alert-circle", title: ui.course.errorTitle, body: ui.course.errorBody })
      );
      return;
    }
    selectedFile = file;
    alertBox.hidden = true;
    renderChosen();
  };
  reader.onerror = () => {
    showAlert(
      bannerHtml({ tone: "error", iconName: "alert-circle", title: ui.course.errorTitle, body: ui.course.errorBody })
    );
  };
  reader.readAsText(file);
}

dropzone.addEventListener("click", () => fileInput.click());
dropzone.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    fileInput.click();
  }
});
fileInput.addEventListener("change", () => acceptFile(fileInput.files?.[0]));

["dragenter", "dragover"].forEach((name) =>
  dropzone.addEventListener(name, (event) => {
    event.preventDefault();
    dropzone.classList.add("is-dragover");
  })
);
["dragleave", "dragend"].forEach((name) =>
  dropzone.addEventListener(name, () => dropzone.classList.remove("is-dragover"))
);
dropzone.addEventListener("drop", (event) => {
  event.preventDefault();
  dropzone.classList.remove("is-dragover");
  acceptFile(event.dataTransfer?.files?.[0]);
});

templateButton.addEventListener("click", () => {
  const csv = "matric,name\n21/0123,Ada Obi\n21/0456,Bola Adeyemi\n";
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = "classlock-roster-template.csv";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 500);
});

function paintCourse() {
  if (!course) {
    $("#course-code").textContent = ui.course.notFound;
    $("#course-title").textContent = ui.course.titleFallback;
    $("#course-meta").textContent = "";
    return;
  }
  $("#course-code").textContent = course.code;
  $("#course-title").textContent = course.title;
  $("#course-meta").textContent = `${course.enrolled_count} students on the roster`;
}

async function boot() {
  if (state === "loading") {
    $("#course-meta").innerHTML = '<span class="skeleton" style="display:inline-block;height:12px;width:120px"></span>';
    return;
  }
  let me;
  try {
    me = await api("/api/auth/me");
  } catch (error) {
    if (error.status === 401 || error.code === "NOT_SIGNED_IN") {
      window.location.assign(withMockParams("/login?next=%2Flecturer%2Fcourse"));
      return;
    }
    showAlert(bannerHtml({ tone: "error", iconName: "wifi-off", title: ui.course.errorTitle, body: ui.course.errorBody }));
    return;
  }
  if (me.role !== "lecturer") {
    window.location.assign(withMockParams("/student"));
    return;
  }
  $("#account-name").textContent = me.full_name;
  $("#account-avatar").textContent = initials(me.full_name);

  try {
    const data = await api("/api/lecturer/courses");
    courses = data.courses || [];
    const wanted = Number(params().get("id") || 0);
    course = courses.find((item) => item.id === wanted) || courses[0] || null;
    paintCourse();
  } catch (error) {
    showAlert(
      bannerHtml({ tone: "error", iconName: "alert-circle", title: ui.course.notFound, body: ui.course.errorBody })
    );
  }

  if (state === "drag") dropzone.classList.add("is-dragover");
  if (state === "chosen" || state === "result") {
    selectedFile = new File(["matric,name\n"], "BIO101-roster.csv", { type: "text/csv" });
    fileText = `matric,name\n${Array.from({ length: 48 }, (_, i) => `21/${1000 + i},Student ${i + 1}`).join("\n")}`;
    renderChosen();
    if (state === "result") window.setTimeout(upload, 60);
  }
  if (state === "error") {
    showAlert(
      bannerHtml({ tone: "error", iconName: "alert-circle", title: ui.course.errorTitle, body: ui.course.errorBody })
    );
  }
}

boot();
