import { isMock } from "./config.js";

export class ApiError extends Error {
  constructor(code, status = 0, extra = {}) {
    super(code);
    this.name = "ApiError";
    this.code = code;
    this.status = status;
    this.extra = extra || {};
  }
}

let mockPromise = null;

async function loadMock() {
  if (!isMock()) return null;
  if (!mockPromise) {
    mockPromise = import("./mock.js").then((module) =>
      module.createMock((code, status, extra) => new ApiError(code, status, extra))
    );
  }
  return mockPromise;
}

const DEFAULT_TIMEOUT = 12000;

export async function api(path, { method = "GET", body, timeoutMs = DEFAULT_TIMEOUT } = {}) {
  const mock = await loadMock();
  if (mock) return mock.request(path, { method, body });

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  let response;
  try {
    response = await fetch(path, {
      method,
      credentials: "same-origin",
      headers: body === undefined ? { Accept: "application/json" } : { Accept: "application/json", "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
  } catch {
    throw new ApiError("SERVER_UNREACHABLE", 0);
  } finally {
    window.clearTimeout(timer);
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (!response.ok) {
    throw new ApiError(data?.code || "SERVER_ERROR", response.status, data || {});
  }
  return data;
}

export async function logout() {
  try {
    await api("/api/auth/logout", { method: "POST" });
  } catch {
    /* signing out locally is enough if the server is unreachable */
  }
}

export async function me() {
  return api("/api/auth/me");
}
