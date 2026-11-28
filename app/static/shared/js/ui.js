import { ui, fmt } from "./messages.js";

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function icon(name, className = "icon") {
  return `<svg class="${className}" aria-hidden="true" focusable="false"><use href="/static/shared/icons.svg#i-${name}"></use></svg>`;
}

/* --- Live region --------------------------------------------------------- */
let liveRegion = null;
export function announce(text) {
  if (!liveRegion) {
    liveRegion = document.createElement("div");
    liveRegion.setAttribute("aria-live", "polite");
    liveRegion.setAttribute("aria-atomic", "true");
    liveRegion.className = "visually-hidden";
    document.body.appendChild(liveRegion);
  }
  liveRegion.textContent = "";
  window.setTimeout(() => {
    liveRegion.textContent = text;
  }, 30);
}

/* --- Toasts -------------------------------------------------------------- */
let toastRegion = null;
export function toast(message, variant = "success") {
  if (!toastRegion) {
    toastRegion = document.createElement("div");
    toastRegion.className = "toast-region";
    toastRegion.setAttribute("role", "status");
    document.body.appendChild(toastRegion);
  }
  const node = document.createElement("div");
  node.className = `toast toast--${variant}`;
  node.innerHTML = `${icon(variant === "error" ? "alert-circle" : "check-circle")}<span>${escapeHtml(
    message
  )}</span><button class="toast__close" type="button" aria-label="${escapeHtml(ui.common.dismiss)}">${icon(
    "x",
    "icon icon--sm"
  )}</button>`;
  node.querySelector(".toast__close").addEventListener("click", () => node.remove());
  toastRegion.appendChild(node);
  window.setTimeout(() => node.remove(), 5000);
}

/* --- Banners ------------------------------------------------------------- */
export function bannerHtml({
  title = "",
  body = "",
  tone = "error",
  iconName = "alert-circle",
  id = "",
  actionLabel = "",
  actionHref = "",
}) {
  const action =
    actionLabel && actionHref
      ? `<a class="banner__action btn btn--sm btn--secondary" href="${escapeHtml(actionHref)}">${escapeHtml(
          actionLabel
        )}</a>`
      : "";
  return `<div class="banner banner--${tone}"${id ? ` id="${id}"` : ""}>${icon(
    iconName,
    "icon icon--sm"
  )}<div class="banner__body">${title ? `<div class="banner__title">${escapeHtml(title)}</div>` : ""}${
    body ? `<div>${escapeHtml(body)}</div>` : ""
  }</div>${action}</div>`;
}

/* --- Async buttons ------------------------------------------------------- */
export function setBusy(button, busy, label = ui.common.loading) {
  if (!button) return;
  if (busy) {
    if (!button.dataset.idleLabel) button.dataset.idleLabel = button.innerHTML;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    button.innerHTML = `<span class="btn__spinner" aria-hidden="true"></span><span>${escapeHtml(label)}</span>`;
  } else {
    button.disabled = false;
    button.removeAttribute("aria-busy");
    if (button.dataset.idleLabel) {
      button.innerHTML = button.dataset.idleLabel;
      delete button.dataset.idleLabel;
    }
  }
}

/* --- Modal with focus trap ---------------------------------------------- */
let openModalEl = null;
let lastFocused = null;

function focusable(modal) {
  return $$(
    'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
    modal
  ).filter((node) => node.offsetParent !== null || node === document.activeElement);
}

function onKeydown(event) {
  if (!openModalEl) return;
  if (event.key === "Escape") {
    event.preventDefault();
    closeModal(openModalEl);
    return;
  }
  if (event.key !== "Tab") return;
  const nodes = focusable(openModalEl);
  if (!nodes.length) return;
  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

export function openModal(modal) {
  if (!modal || openModalEl) return;
  lastFocused = document.activeElement;
  openModalEl = modal;
  modal.hidden = false;
  document.body.classList.add("no-scroll");
  document.addEventListener("keydown", onKeydown);
  const nodes = focusable(modal);
  (nodes[0] || modal).focus({ preventScroll: true });
}

export function closeModal(modal = openModalEl) {
  if (!modal) return;
  modal.hidden = true;
  if (openModalEl === modal) openModalEl = null;
  document.body.classList.remove("no-scroll");
  document.removeEventListener("keydown", onKeydown);
  if (lastFocused && typeof lastFocused.focus === "function") lastFocused.focus({ preventScroll: true });
}

/* --- Menus --------------------------------------------------------------- */
export function initMenu(button, panel) {
  if (!button || !panel) return;
  const close = () => {
    panel.hidden = true;
    button.setAttribute("aria-expanded", "false");
  };
  button.addEventListener("click", (event) => {
    event.stopPropagation();
    const isOpen = !panel.hidden;
    if (isOpen) {
      close();
    } else {
      panel.hidden = false;
      button.setAttribute("aria-expanded", "true");
      const first = focusable(panel)[0];
      if (first) first.focus();
    }
  });
  document.addEventListener("click", (event) => {
    if (panel.hidden) return;
    if (!panel.contains(event.target) && !button.contains(event.target)) close();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) {
      close();
      button.focus();
    }
  });
}

/* --- Countdown ----------------------------------------------------------- */
export function startCountdown(seconds, { onTick, onDone, interval = 250 } = {}) {
  const total = Math.max(0, Number(seconds) || 0);
  const deadline = Date.now() + total * 1000;
  let stopped = false;
  const tick = () => {
    if (stopped) return;
    const remaining = Math.max(0, (deadline - Date.now()) / 1000);
    if (onTick) onTick(remaining, total);
    if (remaining <= 0) {
      stopped = true;
      window.clearInterval(timer);
      if (onDone) onDone();
    }
  };
  const timer = window.setInterval(tick, interval);
  tick();
  return {
    stop() {
      stopped = true;
      window.clearInterval(timer);
    },
    get remaining() {
      return Math.max(0, (deadline - Date.now()) / 1000);
    },
  };
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function formatTemplate(template, values) {
  return fmt(template, values);
}

/* --- Clipboard ----------------------------------------------------------- */
export async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try {
      ok = document.execCommand("copy");
    } catch {
      ok = false;
    }
    area.remove();
    return ok;
  }
}

/* --- Session guard ------------------------------------------------------- */
export async function requireSession(apiGetMe, role) {
  try {
    const me = await apiGetMe();
    if (role && me.role !== role) {
      window.location.assign(me.role === "lecturer" ? "/lecturer" : "/student");
      return null;
    }
    return me;
  } catch (error) {
    if (error.code === "SERVER_UNREACHABLE") {
      window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
      return null;
    }
    if (error.status === 401 || error.code === "NOT_SIGNED_IN") {
      window.location.assign(`/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
      return null;
    }
    throw error;
  }
}
