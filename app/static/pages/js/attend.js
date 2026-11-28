import { api, logout } from "/static/shared/js/api.js";
import { ui, reasonMessage } from "/static/shared/js/messages.js";
import { $, setBusy, bannerHtml, announce, icon, escapeHtml } from "/static/shared/js/ui.js";
import { forcedState, params, withMockParams } from "/static/shared/js/config.js";
import { clockFromSeconds, formatDate, formatTime } from "/static/shared/js/format.js";

const token = params().get("t") || "";
const state = forcedState();
const bodyEl = $("#attend-body");
const footerEl = $("#attend-footer");
const identity = $("#identity");

let currentUser = null;
let submitting = false;
let renderToken = 0;

function loginHref() {
  const next = `${window.location.pathname}${window.location.search}`;
  return `/login?next=${encodeURIComponent(next)}`;
}

function studentHref() {
  return withMockParams("/student");
}

function markResult() {
  document.body.classList.add("is-result", "is-light-header");
  $("#attend-logo")?.classList.remove("logo--on-dark");
  identity.hidden = true;
}

function markForm() {
  document.body.classList.remove("is-result", "is-light-header");
  $("#attend-logo")?.classList.add("logo--on-dark");
  identity.hidden = false;
}

function renderFooter({ label, variant = "primary", onClick = null, href = "", disabled = false }) {
  footerEl.hidden = !label;
  footerEl.innerHTML = "";
  if (!label) return null;
  let node;
  if (href) {
    node = document.createElement("a");
    node.href = href;
  } else {
    node = document.createElement("button");
    node.type = "button";
    if (onClick) node.addEventListener("click", onClick);
  }
  node.className = `btn btn--${variant} attend__action`;
  node.id = "attend-action";
  node.textContent = label;
  if (disabled) node.disabled = true;
  footerEl.appendChild(node);
  return node;
}

function renderSkeleton() {
  footerEl.hidden = true;
  bodyEl.innerHTML = `
    <div class="attend__skeleton" aria-busy="true" aria-label="${ui.attend.loading}">
      <div class="skeleton" style="height:12px;width:30%"></div>
      <div class="skeleton" style="height:36px;width:88%;border-radius:10px"></div>
      <div class="skeleton" style="height:18px;width:62%;border-radius:8px"></div>
      <div class="skeleton" style="height:88px;border-radius:22px;margin-top:18px"></div>
    </div>`;
}

function frameMarkup({ tone = "error", iconName = "alert-circle", title, body, meta = "" }) {
  return `
    <div class="attend__frame">
      <div class="disc disc--${tone}" aria-hidden="true">
        <span class="disc__ring disc__ring--outer"></span>
        <span class="disc__ring disc__ring--inner"></span>
        <span class="disc__core">${icon(iconName, "icon")}</span>
      </div>
      <h1 class="attend__frame-title">${escapeHtml(title)}</h1>
      ${body ? `<p class="attend__frame-body">${escapeHtml(body)}</p>` : ""}
      ${meta ? `<p class="attend__frame-meta">${meta}</p>` : ""}
    </div>`;
}

function renderErrorFrame(code, extra = {}) {
  markResult();
  bodyEl.innerHTML = frameMarkup({
    tone: "error",
    iconName: "alert-circle",
    title: ui.attend.offlineTitle,
    body: ui.attend.offlineBody,
  });
  renderFooter({
    label: ui.attend.retry,
    variant: "primary",
    onClick: () => boot(),
  });
  announce(ui.attend.offlineTitle);
  return code;
}

function renderNoToken() {
  markResult();
  bodyEl.innerHTML = `
    <div class="attend__frame">
      <div class="disc disc--neutral" aria-hidden="true">
        <span class="disc__ring disc__ring--outer"></span>
        <span class="disc__ring disc__ring--inner"></span>
        <span class="disc__core">${icon("qr", "icon")}</span>
      </div>
      <h1 class="attend__frame-title">${ui.attend.noTokenTitle}</h1>
      <p class="attend__frame-body">${ui.attend.noTokenBody}</p>
    </div>`;
  renderFooter({ label: ui.attend.viewAttendance, variant: "secondary", href: studentHref() });
}

function rejectFrame(error) {
  const code = error.code || "SERVER_ERROR";
  if (code === "RATE_LIMITED") return renderRateLimited(error.extra?.retry_after_seconds || 30);
  if (code === "ALREADY_RECORDED") return renderAlready(error.extra || {});
  if (code === "SERVER_UNREACHABLE") {
    markResult();
    bodyEl.innerHTML = frameMarkup({
      iconName: "wifi-off",
      title: ui.attend.offlineTitle,
      body: ui.attend.offlineBody,
    });
    renderFooter({ label: ui.attend.retry, variant: "primary", onClick: () => boot() });
    announce(ui.attend.offlineTitle);
    return;
  }
  const message = reasonMessage(code);
  const retryable = code === "NOT_ON_CLASSROOM_NETWORK" || code === "SERVER_ERROR" || code === "DEFAULT";
  markResult();
  bodyEl.innerHTML = frameMarkup({
    tone: message.tone === "success" ? "success" : "error",
    iconName: message.icon,
    title: message.title,
    body: message.body,
  });
  renderFooter(
    retryable
      ? { label: message.action || ui.attend.retry, variant: "primary", onClick: () => boot() }
      : { label: ui.attend.viewAttendance, variant: "secondary", href: studentHref() }
  );
  announce(`${message.title} ${message.body}`);
}

function renderRateLimited(seconds) {
  markResult();
  let remaining = Math.max(1, Math.ceil(seconds));
  const paint = () => {
    const message = reasonMessage("RATE_LIMITED", { seconds: remaining });
    bodyEl.innerHTML = frameMarkup({
      iconName: "clock",
      title: message.title,
      body: message.body,
    });
  };
  paint();
  const button = renderFooter({ label: ui.attend.retry, variant: "primary", disabled: true });
  const timer = window.setInterval(() => {
    remaining -= 1;
    if (remaining <= 0) {
      window.clearInterval(timer);
      if (button) {
        button.disabled = false;
        button.addEventListener("click", () => boot());
      }
      return;
    }
    paint();
  }, 1000);
}

function ticketMarkup({ tone, discIcon, title, subtitle = "", payload, chip }) {
  return `
    <article class="ticket attend__ticket">
      <div class="ticket__head">
        <div class="disc disc--${tone} attend__ticket-disc" aria-hidden="true">
          <span class="disc__ring disc__ring--outer"></span>
          <span class="disc__ring disc__ring--inner"></span>
          <span class="disc__core">${icon(discIcon, "icon")}</span>
        </div>
        <h1 class="ticket__title">${escapeHtml(title)}</h1>
        ${subtitle ? `<p class="attend__frame-body">${escapeHtml(subtitle)}</p>` : ""}
      </div>
      <div class="ticket__perf" aria-hidden="true"></div>
      <div class="ticket__body">
        <div class="ticket__row">
          <span class="ticket__label">${ui.attend.course}</span>
          <div class="ticket__value"><strong>${escapeHtml(payload.course_code)}</strong><span>${escapeHtml(payload.course_title)}</span></div>
        </div>
        <div class="ticket__row">
          <span class="ticket__label">${ui.attend.time}</span>
          <div class="ticket__value"><strong>${formatTime(payload.recorded_at)}</strong><span>${formatDate(payload.recorded_at)}</span></div>
        </div>
        <div class="ticket__row">
          <span class="ticket__label">${ui.attend.student}</span>
          <div class="ticket__value"><strong>${escapeHtml(payload.student_name)}</strong><span>${escapeHtml(payload.matric_no)}</span></div>
        </div>
        ${chip}
      </div>
    </article>`;
}

function renderSuccess(payload) {
  markResult();
  bodyEl.innerHTML = ticketMarkup({
    tone: "success",
    discIcon: "check",
    title: ui.attend.successTitle,
    payload,
    chip: `<span class="ticket__chip">${icon("lock", "icon icon--sm")}${ui.attend.networkChip}</span>`,
  });
  renderFooter({ label: ui.attend.viewAttendance, variant: "secondary", href: studentHref() });
  announce(`${ui.attend.successTitle}. ${payload.course_code}.`);
}

function renderAlready(payload) {
  markResult();
  bodyEl.innerHTML = ticketMarkup({
    tone: "success",
    discIcon: "check-circle",
    title: ui.attend.alreadyTitle,
    subtitle: ui.attend.alreadyBody,
    payload,
    chip: `<span class="ticket__chip ticket__chip--neutral">${icon("clock", "icon icon--sm")}${ui.attend.recordedAt} ${formatTime(
      payload.recorded_at
    )}</span>`,
  });
  renderFooter({ label: ui.attend.viewAttendance, variant: "secondary", href: studentHref() });
  announce(ui.attend.alreadyTitle);
}

function paintCells(input, entry) {
  const digits = input.value.split("");
  const cells = entry.querySelectorAll(".code-cell");
  const focused = document.activeElement === input;
  cells.forEach((cell, index) => {
    cell.textContent = digits[index] || "";
    cell.dataset.state = digits[index] ? "filled" : "empty";
    cell.classList.toggle("is-active", focused && index === Math.min(digits.length, 3) && digits.length < 4);
  });
}

function showWrong(error, { input, entry, alert, button }) {
  const attempts = Number(error.extra?.attempts_left ?? 0);
  const message = reasonMessage("WRONG_CHALLENGE", { attempts });
  entry.classList.add("is-error");
  alert.hidden = false;
  alert.innerHTML = bannerHtml({
    tone: "warning",
    iconName: "alert-triangle",
    body: message.body,
  });
  input.value = "";
  paintCells(input, entry);
  button.disabled = true;
  input.focus();
  announce(message.body);
}

function renderForm(info) {
  const render = ++renderToken;
  markForm();
  identity.innerHTML = currentUser
    ? `<span>${ui.attend.signedInAs
        .replace("{name}", `<strong>${escapeHtml(currentUser.full_name)}</strong>`)
        .replace("{matric}", escapeHtml(currentUser.matric_no || ""))}</span><button class="attend__notyou" id="not-you" type="button">${
        ui.attend.notYou
      }</button>`
    : "";
  $("#not-you")?.addEventListener("click", async () => {
    await logout();
    window.location.assign(loginHref());
  });

  bodyEl.innerHTML = `
    <p class="attend__course">${info.course_code}</p>
    <h1 class="attend__title">${ui.attend.prompt}</h1>
    <p class="attend__hint">${ui.attend.rotation.replace("{seconds}", String(info.rotate_seconds))}</p>
    <div class="attend__code">
      <div class="code-entry" id="code-entry">
        <label class="visually-hidden" for="code">${ui.attend.codeLabel}</label>
        <input class="code-entry__native" id="code" inputmode="numeric" pattern="[0-9]*" maxlength="4"
          autocomplete="off" autocorrect="off" spellcheck="false" aria-describedby="code-hint" autofocus />
        <div class="code-entry__cells" aria-hidden="true">
          ${[0, 1, 2, 3].map(() => '<div class="code-cell" data-state="empty"></div>').join("")}
        </div>
      </div>
      <p class="visually-hidden" id="code-hint">${ui.attend.enterDigit}</p>
      <div class="attend__inline-alert" id="form-alert" hidden></div>
    </div>`;

  const input = $("#code");
  const entry = $("#code-entry");
  const alert = $("#form-alert");
  const button = renderFooter({ label: ui.attend.submit, variant: "primary", disabled: true });

  const paint = () => paintCells(input, entry);
  const sync = () => {
    paint();
    button.disabled = input.value.length !== 4 || submitting;
    entry.classList.remove("is-error");
  };

  input.addEventListener("input", () => {
    const digits = input.value.replace(/\D/g, "").slice(0, 4);
    if (input.value !== digits) input.value = digits;
    sync();
  });
  input.addEventListener("focus", paint);
  input.addEventListener("blur", paint);
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault();
      submitCode();
    }
  });
  button.addEventListener("click", submitCode);

  async function submitCode() {
    if (submitting || render !== renderToken) return;
    const code = input.value;
    if (code.length !== 4) return;
    submitting = true;
    setBusy(button, true, ui.attend.submitting);
    input.blur();
    try {
      const payload = await api("/api/student/attend", {
        method: "POST",
        body: { token, code },
      });
      renderSuccess(payload);
    } catch (error) {
      submitting = false;
      if (error.code === "WRONG_CHALLENGE") {
        setBusy(button, false);
        showWrong(error, { input, entry, alert, button });
        return;
      }
      rejectFrame(error);
    }
  }

  paint();
  applyPreset(input, button, paint);
}

function applyPreset(input, button, paint) {
  if (!state) return;
  if (state === "partial") {
    input.value = "48";
    paint();
    button.disabled = true;
  } else if (state === "filled") {
    input.value = "4827";
    paint();
    button.disabled = false;
  } else if (state === "submitting") {
    input.value = "4827";
    paint();
    submitting = true;
    setBusy(button, true, ui.attend.submitting);
  } else if (
    ["success", "ALREADY_RECORDED", "WRONG_CHALLENGE", "NOT_ENROLLED", "LOCKED_OUT_SESSION"].includes(state)
  ) {
    input.value = "4827";
    paint();
    button.disabled = false;
    window.setTimeout(() => button.click(), 40);
  }
}

async function loadSession() {
  if (state === "loading") {
    renderSkeleton();
    return;
  }
  try {
    const info = await api(`/api/student/session-info?token=${encodeURIComponent(token)}`);
    renderForm(info);
  } catch (error) {
    if (error.status === 401 || error.code === "NOT_SIGNED_IN") {
      window.location.assign(loginHref());
      return;
    }
    rejectFrame(error);
  }
}

async function boot() {
  renderToken += 1;
  submitting = false;
  document.body.classList.remove("is-result", "is-light-header");
  $("#attend-logo")?.classList.add("logo--on-dark");
  footerEl.hidden = true;
  renderSkeleton();
  try {
    currentUser = await api("/api/auth/me");
  } catch (error) {
    if (error.status === 401 || error.code === "NOT_SIGNED_IN") {
      window.location.assign(loginHref());
      return;
    }
    renderErrorFrame(error.code);
    return;
  }
  if (!token) {
    renderNoToken();
    return;
  }
  await loadSession();
}

boot();
