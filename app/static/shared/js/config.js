export const CONFIG = {
  timeZone: "Africa/Lagos",
  appName: "ClassLock",
  tagline: "Presence before permission.",
  maxContentWidth: 480,
};

export const STORAGE = {
  courseId: "classlock:last-course",
  duration: "classlock:last-duration",
};

export function params() {
  return new URLSearchParams(window.location.search);
}

export function isMock() {
  return params().get("mock") === "1";
}

export function forcedState() {
  return params().get("state") || "";
}

/** Keep mock/state flags alive when a page builds a link. */
export function withMockParams(path) {
  const url = new URL(path, window.location.origin);
  const current = params();
  for (const key of ["mock", "state", "role"]) {
    if (current.has(key)) url.searchParams.set(key, current.get(key));
  }
  return `${url.pathname}${url.search}`;
}

export function nextParam() {
  const raw = params().get("next") || "";
  if (!raw.startsWith("/")) return "";
  return raw;
}

export function readStorage(key, fallback = null) {
  try {
    const value = window.localStorage.getItem(key);
    return value === null ? fallback : value;
  } catch {
    return fallback;
  }
}

export function writeStorage(key, value) {
  try {
    window.localStorage.setItem(key, String(value));
  } catch {
    /* storage can be disabled; remembering is optional */
  }
}
