import { ui } from "/static/shared/js/messages.js";
import { params } from "/static/shared/js/config.js";
import { $ } from "/static/shared/js/ui.js";

const state = params().get("state") || "not-found";
const iconUse = $("#disc use");

const variants = {
  unavailable: {
    title: ui.system.unavailableTitle,
    body: ui.system.unavailableBody,
    action: ui.system.unavailableAction,
    icon: "lock",
  },
  offline: {
    title: ui.system.offlineTitle,
    body: ui.system.offlineBody,
    action: ui.system.offlineAction,
    icon: "wifi-off",
  },
  default: {
    title: ui.system.notFoundTitle,
    body: ui.system.notFoundBody,
    action: ui.system.notFoundAction,
    icon: "alert-circle",
  },
};

const variant = variants[state] || variants.default;
document.title = `${variant.title.replace(/\.$/, "")} · ClassLock`;
$("#sys-title").textContent = variant.title;
$("#sys-body").textContent = variant.body;
iconUse.setAttribute("href", `/static/shared/icons.svg#i-${variant.icon}`);

const action = $("#sys-action");
action.textContent = variant.action;

if (state === "offline") {
  action.setAttribute("href", window.location.pathname);
  action.addEventListener("click", (event) => {
    event.preventDefault();
    window.location.reload();
  });
} else {
  action.setAttribute("href", "/");
}
