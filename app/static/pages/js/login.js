import { api } from "/static/shared/js/api.js";
import { ui, reasonMessage, fmt } from "/static/shared/js/messages.js";
import { $, setBusy, bannerHtml, announce, initMenu } from "/static/shared/js/ui.js";
import { forcedState, isMock, nextParam, params, withMockParams } from "/static/shared/js/config.js";
import { clockFromSeconds } from "/static/shared/js/format.js";

const form = $("#login-form");
const identifier = $("#identifier");
const password = $("#password");
const submit = $("#login-submit");
const alertBox = $("#alert");
const notice = $("#notice");
const toggle = $("#toggle-password");
const next = nextParam();
const state = forcedState();

/* Links keep ?mock=1 / ?state= so review flows stay inside mock mode. */
$("#register-link").href = withMockParams("/register");

if (next.startsWith("/attend")) {
  notice.hidden = false;
  notice.innerHTML = bannerHtml({
    tone: "info",
    iconName: "qr",
    body: "Sign in to mark your attendance.",
  });
}

if (params().get("registered") === "1") {
  notice.hidden = false;
  notice.innerHTML = bannerHtml({
    tone: "success",
    iconName: "check-circle",
    body: ui.register.fallbackBody,
  });
}

function showBanner(html) {
  alertBox.hidden = false;
  alertBox.innerHTML = html;
}

function clearBanner() {
  alertBox.hidden = true;
  alertBox.innerHTML = "";
}

let lockTimer = null;
function lockFor(seconds) {
  let remaining = Math.max(0, Math.ceil(seconds));
  submit.disabled = true;
  const render = () => {
    const text = fmt(reasonMessage("ACCOUNT_LOCKED", { seconds: clockFromSeconds(remaining) }).body, {});
    showBanner(
      bannerHtml({
        tone: "error",
        iconName: "lock",
        title: reasonMessage("ACCOUNT_LOCKED").title,
        body: text,
      })
    );
  };
  render();
  window.clearInterval(lockTimer);
  lockTimer = window.setInterval(() => {
    remaining -= 1;
    if (remaining <= 0) {
      window.clearInterval(lockTimer);
      submit.disabled = false;
      clearBanner();
      announce("You can try signing in again.");
      return;
    }
    render();
  }, 1000);
}

function failWith(code, extra = {}) {
  if (code === "ACCOUNT_LOCKED") {
    lockFor(extra.retry_after_seconds || 60);
    return;
  }
  const message = reasonMessage(code, extra);
  showBanner(
    bannerHtml({
      tone: code === "BAD_CREDENTIALS" ? "error" : message.tone,
      iconName: message.icon,
      title: message.title,
      body: message.body,
    })
  );
  announce(`${message.title} ${message.body}`);
}

function destination(role) {
  if (next) return withMockParams(next);
  return withMockParams(role === "lecturer" ? "/lecturer" : "/student");
}

async function signIn(identifierValue, passwordValue) {
  clearBanner();
  setBusy(submit, true, ui.login.submitting);
  try {
    const user = await api("/api/auth/login", {
      method: "POST",
      body: { identifier: identifierValue, password: passwordValue },
    });
    window.location.assign(destination(user.role));
  } catch (error) {
    setBusy(submit, false);
    if (error.code === "SERVER_UNREACHABLE") {
      showBanner(
        bannerHtml({
          tone: "error",
          iconName: "wifi-off",
          title: ui.system.offlineTitle,
          body: ui.system.offlineBody,
        })
      );
    } else {
      failWith(error.code, error.extra);
    }
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!form.reportValidity()) return;
  signIn(identifier.value.trim(), password.value);
});

toggle.addEventListener("click", () => {
  const visible = password.type === "text";
  password.type = visible ? "password" : "text";
  toggle.setAttribute("aria-pressed", String(!visible));
  toggle.setAttribute("aria-label", visible ? ui.login.showPassword : ui.login.hidePassword);
});

/* Already signed in? Go straight through. */
(async () => {
  if (isMock()) return;
  try {
    const me = await api("/api/auth/me");
    window.location.assign(destination(me.role));
  } catch {
    /* signed out is the expected case */
  }
})();

/* Review states: fill the form and exercise the real handlers. */
if (state) {
  identifier.value = "okoro@classlock.local";
  password.value = "lecturer1234";
  if (state === "submitting") {
    setBusy(submit, true, ui.login.submitting);
  } else {
    window.setTimeout(() => form.requestSubmit(), 10);
  }
}
