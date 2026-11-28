import { api } from "/static/shared/js/api.js";
import { ui, reasonMessage } from "/static/shared/js/messages.js";
import { $, setBusy, bannerHtml, announce, icon } from "/static/shared/js/ui.js";
import { forcedState, isMock, withMockParams } from "/static/shared/js/config.js";

const form = $("#register-form");
const card = $("#register-card");
const alertBox = $("#alert");
const submit = $("#register-submit");
const password = $("#register-password");
const toggle = $("#toggle-password");
const state = forcedState();

$("#login-link").href = withMockParams("/login");

function showBanner(html) {
  alertBox.hidden = false;
  alertBox.innerHTML = html;
}

function failWith(code) {
  if (code === "ALREADY_REGISTERED") {
    showBanner(
      bannerHtml({
        tone: "warning",
        iconName: "user",
        title: reasonMessage(code).title,
        body: reasonMessage(code).body,
        actionLabel: ui.register.signInInstead,
        actionHref: withMockParams("/login"),
      })
    );
  } else if (code === "SERVER_UNREACHABLE") {
    showBanner(
      bannerHtml({
        tone: "error",
        iconName: "wifi-off",
        title: ui.system.offlineTitle,
        body: ui.system.offlineBody,
      })
    );
  } else {
    const message = reasonMessage(code);
    showBanner(
      bannerHtml({ tone: message.tone, iconName: message.icon, title: message.title, body: message.body })
    );
  }
  announce("There was a problem creating your account.");
}

function showSuccess() {
  const disc = `
    <div class="disc disc--success" aria-hidden="true">
      <span class="disc__ring disc__ring--outer"></span>
      <span class="disc__ring disc__ring--inner"></span>
      <span class="disc__core">${icon("check", "icon")}</span>
    </div>`;
  card.innerHTML = `
    <div class="auth__success">
      ${disc}
      <h2 class="auth__title">${ui.register.successTitle}</h2>
      <p class="auth__subtitle">${ui.register.successBody}</p>
      <a class="btn btn--secondary btn--block" href="${withMockParams("/student")}">${ui.attend.viewAttendance}</a>
    </div>`;
  announce(ui.register.successTitle);
}

async function register(payload) {
  alertBox.hidden = true;
  setBusy(submit, true, ui.register.submitting);
  try {
    await api("/api/auth/register", { method: "POST", body: payload });
    showSuccess();
    if (!isMock()) {
      window.setTimeout(() => window.location.assign(withMockParams("/student")), 900);
    }
  } catch (error) {
    setBusy(submit, false);
    if (error.code === "SERVER_UNREACHABLE") {
      failWith("SERVER_UNREACHABLE");
    } else {
      failWith(error.code);
    }
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!form.reportValidity()) return;
  register({
    course_code: $("#course-code").value.trim(),
    full_name: $("#full-name").value.trim(),
    matric_no: $("#matric").value.trim(),
    password: password.value,
  });
});

toggle.addEventListener("click", () => {
  const visible = password.type === "text";
  password.type = visible ? "password" : "text";
  toggle.setAttribute("aria-pressed", String(!visible));
  toggle.setAttribute("aria-label", visible ? ui.login.showPassword : ui.login.hidePassword);
});

if (state) {
  $("#course-code").value = "BIO101";
  $("#full-name").value = "Ada Obi";
  $("#matric").value = "21/0123";
  password.value = "student1234";
  if (state === "success") {
    showSuccess();
  } else {
    window.setTimeout(() => form.requestSubmit(), 10);
  }
}
