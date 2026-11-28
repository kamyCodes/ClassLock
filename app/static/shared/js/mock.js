/**
 * Mock data for design review (?mock=1). Loaded dynamically by api.js and
 * never imported by the real code path.
 */
import { forcedState, params } from "./config.js";

const FIRST = [
  "Ada", "Ifeoma", "Tunde", "Grace", "Emeka", "Amara", "Yusuf", "Ngozi",
  "Kelechi", "Chidi", "Fatima", "Bola", "Nnamdi", "Zainab", "Segun", "Chioma",
];
const LAST = [
  "Obi", "Chukwuemeka-Adebayo", "Bakare", "Etim", "Nwosu", "Eze", "Danjuma", "Ibe",
  "Anosike", "Okonkwo", "Bello", "Adeyemi", "Okafor", "Yusuf", "Adebayo", "Nwachukwu",
];

const iso = (date) => new Date(date).toISOString().replace(/\.\d{3}Z$/, "Z");
const at = (secondsFromNow) => iso(Date.now() + secondsFromNow * 1000);

const COURSES = [
  { id: 1, code: "BIO101", title: "Introduction to Biology", enrolled_count: 48 },
  { id: 2, code: "CHM102", title: "General Chemistry", enrolled_count: 300 },
  { id: 3, code: "PHY103", title: "Mechanics", enrolled_count: 86 },
];

function buildRoster(size, seed = 0) {
  return Array.from({ length: size }, (_, index) => {
    const first = index === 0 ? "Ada" : FIRST[(index + seed) % FIRST.length];
    const last = index === 0 ? "Obi" : LAST[(index * 3 + seed) % LAST.length];
    const middle = index < FIRST.length ? "" : `${String.fromCharCode(65 + (Math.floor(index / FIRST.length) % 26))}. `;
    const matric = index === 0 ? "21/0123" : `21/${String(1000 + index + seed).padStart(4, "0")}`;
    return {
      roster_id: index + 1,
      student_id: 100 + index,
      name: `${first} ${middle}${last}`,
      matric_no: matric,
      checked_in: index < 42,
      recorded_at: index < 42 ? at(-(index * 9 + 20)) : null,
      method: index < 42 ? "self" : null,
    };
  });
}

const ROSTERS = { 1: buildRoster(48), 2: buildRoster(300, 7), 3: buildRoster(86, 3) };

let SESSIONS = [
  {
    id: 1,
    course_id: 1,
    course_code: "BIO101",
    course_title: "Introduction to Biology",
    status: "open",
    started_at: at(-282),
    expires_at: at(462),
    checked_in_count: 42,
    enrolled_count: 48,
    rejected_count: 3,
    head_count: null,
    token: "mock-session-token",
  },
  {
    id: 2,
    course_id: 1,
    course_code: "BIO101",
    course_title: "Introduction to Biology",
    status: "closed",
    started_at: at(-36000),
    expires_at: at(-35400),
    closed_at: at(-35400),
    checked_in_count: 42,
    enrolled_count: 48,
    rejected_count: 6,
    head_count: 45,
    token: "mock-closed-token",
  },
  {
    id: 3,
    course_id: 2,
    course_code: "CHM102",
    course_title: "General Chemistry",
    status: "closed",
    started_at: at(-90000),
    expires_at: at(-89400),
    checked_in_count: 268,
    enrolled_count: 300,
    rejected_count: 4,
    head_count: null,
    token: "mock-chem-token",
  },
  {
    id: 4,
    course_id: 3,
    course_code: "PHY103",
    course_title: "Mechanics",
    status: "closed",
    started_at: at(-180000),
    expires_at: at(-179400),
    checked_in_count: 74,
    enrolled_count: 86,
    rejected_count: 0,
    head_count: null,
    token: "mock-phy-token",
  },
];

const REJECTED = [
  { created_at: at(-7200), ip: "102.89.34.17", reason: "NOT_ON_CLASSROOM_NETWORK", code_attempted: null, name: null, matric_no: null },
  { created_at: at(-7100), ip: "192.168.10.23", reason: "WRONG_CHALLENGE", code_attempted: "4817", name: "Emeka Nwosu", matric_no: "21/0456" },
  { created_at: at(-7000), ip: "192.168.10.31", reason: "WRONG_CHALLENGE", code_attempted: "4829", name: "Tunde Bakare", matric_no: "21/0789" },
  { created_at: at(-6900), ip: "192.168.10.52", reason: "NOT_ENROLLED", code_attempted: null, name: "Kelechi Anosike", matric_no: "21/0999" },
  { created_at: at(-6800), ip: "105.112.7.80", reason: "NOT_ON_CLASSROOM_NETWORK", code_attempted: null, name: null, matric_no: null },
  { created_at: at(-6700), ip: "192.168.10.44", reason: "SESSION_CLOSED", code_attempted: "2065", name: "Grace Etim", matric_no: "21/0512" },
];

const CODES = ["4827", "9134", "2065", "7781"];

function currentChallenge() {
  const step = 30;
  const windowIndex = Math.floor(Date.now() / (step * 1000));
  return {
    code: CODES[windowIndex % CODES.length],
    seconds_remaining: step - Math.floor((Date.now() % (step * 1000)) / 1000),
    expires_at: at(step - Math.floor((Date.now() % (step * 1000)) / 1000)),
    rotate_seconds: step,
    status: "open",
  };
}

function studentFor(pathname) {
  const role = params().get("role") || (pathname.startsWith("/lecturer") ? "lecturer" : "student");
  if (role === "lecturer") {
    return {
      id: 900,
      role: "lecturer",
      full_name: "Dr. Chinedu Okoro",
      first_name: "Chinedu",
      matric_no: null,
    };
  }
  return { id: 1, role: "student", full_name: "Ada Obi", first_name: "Ada", matric_no: "21/0123" };
}

function sessionSummary(session) {
  return { ...session, reused: false };
}

function reportFor(session, state) {
  const roster = ROSTERS[session.course_id] || [];
  const checkedLimit = state === "empty" ? 0 : session.checked_in_count;
  const checked = roster.slice(0, checkedLimit).map((student, index) => ({
    name: student.name,
    matric_no: student.matric_no,
    recorded_at: at(-(checkedLimit - index) * 12 - 30),
    method: index > checkedLimit - 3 ? "manual" : "self",
    reason: index > checkedLimit - 3 ? "Phone died at the door" : null,
  }));
  let headCount = state === "empty" ? null : session.head_count;
  if (state === "head-count-high") headCount = 38;
  if (state === "head-count-low") headCount = 45;
  if (state === "head-count-even") headCount = checked.length;
  const rejected =
    state === "empty" || state === "rejected-empty"
      ? []
      : REJECTED.map((row) => ({
          ...row,
          created_at: at(-3600 + REJECTED.indexOf(row) * 60),
        }));
  return {
    id: session.id,
    course_code: session.course_code,
    course_title: session.course_title,
    started_at: session.started_at,
    closed_at: session.closed_at || null,
    status: session.status,
    head_count: headCount,
    enrolled_count: session.enrolled_count,
    checked_in_count: checked.length,
    rejected_count: rejected.length,
    manual_count: checked.filter((row) => row.method === "manual").length,
    attendance_pct: Math.round((checked.length / session.enrolled_count) * 100),
    checked_in: checked,
    rejected,
  };
}

export function createMock(makeError) {
  return {
    async request(rawPath, { method = "GET", body } = {}) {
      const url = new URL(rawPath, window.location.origin);
      const path = url.pathname;
      const state = forcedState();
      const wait = (ms = 90) => new Promise((resolve) => window.setTimeout(resolve, ms));
      await wait();

      const fail = (code, status = 400, extra = {}) => {
        throw makeError(code, status, extra);
      };

      if (state === "SERVER_UNREACHABLE" || state === "offline" || state === "connection-lost") {
        if (!path.startsWith("/api/auth/me")) fail("SERVER_UNREACHABLE", 0);
      }

      /* --- auth ---------------------------------------------------------- */
      if (path === "/api/auth/me") {
        if (state === "signed-out") fail("NOT_SIGNED_IN", 401);
        return studentFor(window.location.pathname);
      }
      if (path === "/api/auth/login" && method === "POST") {
        if (state === "BAD_CREDENTIALS" || state === "bad-credentials") fail("BAD_CREDENTIALS", 401);
        if (state === "ACCOUNT_LOCKED" || state === "locked") fail("ACCOUNT_LOCKED", 423, { retry_after_seconds: 45 });
        const identifier = String(body?.identifier || "").toLowerCase();
        const lecturer = identifier.includes("@") || identifier.includes("dr") || identifier.includes("okoro");
        return lecturer
          ? { id: 900, role: "lecturer", full_name: "Dr. Chinedu Okoro", first_name: "Chinedu", matric_no: null }
          : { id: 1, role: "student", full_name: "Ada Obi", first_name: "Ada", matric_no: "21/0123" };
      }
      if (path === "/api/auth/register" && method === "POST") {
        if (["ROSTER_NOT_FOUND", "ALREADY_REGISTERED", "WEAK_PASSWORD"].includes(state)) {
          const status = state === "ROSTER_NOT_FOUND" ? 404 : state === "ALREADY_REGISTERED" ? 409 : 400;
          fail(state, status);
        }
        return { id: 1, role: "student", full_name: "Ada Obi", first_name: "Ada", matric_no: "21/0123" };
      }
      if (path === "/api/auth/logout") return { ok: true };

      /* --- student ------------------------------------------------------- */
      if (path === "/api/student/session-info") {
        if (["SESSION_NOT_FOUND", "SESSION_EXPIRED", "SESSION_CLOSED", "NOT_ON_CLASSROOM_NETWORK", "RATE_LIMITED"].includes(state)) {
          const status = state === "SESSION_NOT_FOUND" ? 404 : state === "RATE_LIMITED" ? 429 : state === "NOT_ON_CLASSROOM_NETWORK" ? 403 : 410;
          fail(state, status, state === "RATE_LIMITED" ? { retry_after_seconds: 30 } : {});
        }
        return { course_code: "BIO101", course_title: "Introduction to Biology", status: "open", rotate_seconds: 30 };
      }
      if (path === "/api/student/attend" && method === "POST") {
        const code = String(body?.code || "");
        if (state === "ALREADY_RECORDED") {
          fail("ALREADY_RECORDED", 409, {
            course_code: "BIO101",
            course_title: "Introduction to Biology",
            recorded_at: at(-180),
            student_name: "Ada Obi",
            matric_no: "21/0123",
          });
        }
        if (state === "WRONG_CHALLENGE") fail("WRONG_CHALLENGE", 400, { attempts_left: 3 });
        if (["NOT_ON_CLASSROOM_NETWORK", "NOT_ENROLLED", "LOCKED_OUT_SESSION", "RATE_LIMITED", "SESSION_EXPIRED", "SESSION_CLOSED", "SESSION_NOT_FOUND"].includes(state)) {
          const statuses = {
            NOT_ON_CLASSROOM_NETWORK: 403,
            NOT_ENROLLED: 403,
            LOCKED_OUT_SESSION: 423,
            RATE_LIMITED: 429,
          };
          fail(state, statuses[state] || 410, state === "RATE_LIMITED" ? { retry_after_seconds: 30 } : {});
        }
        if (!state && code && code !== currentChallenge().code) {
          fail("WRONG_CHALLENGE", 400, { attempts_left: 4 });
        }
        return {
          course_code: "BIO101",
          course_title: "Introduction to Biology",
          recorded_at: iso(Date.now()),
          student_name: "Ada Obi",
          matric_no: "21/0123",
        };
      }
      if (path === "/api/student/courses") {
        if (state === "empty" || state === "empty-courses") return { courses: [] };
        return {
          courses: [
            { id: 1, code: "BIO101", title: "Introduction to Biology", attended: 11, total_sessions: 12, attendance_pct: 92 },
            { id: 2, code: "CHM102", title: "General Chemistry", attended: 8, total_sessions: 10, attendance_pct: 80 },
            { id: 3, code: "PHY103", title: "Mechanics", attended: 9, total_sessions: 12, attendance_pct: 75 },
          ],
        };
      }
      if (path === "/api/student/history") {
        if (state === "empty" || state === "empty-history") return { records: [] };
        return {
          records: [
            { course_code: "BIO101", course_title: "Introduction to Biology", recorded_at: at(-1800), method: "self" },
            { course_code: "CHM102", course_title: "General Chemistry", recorded_at: at(-86400), method: "self" },
            { course_code: "PHY103", course_title: "Mechanics", recorded_at: at(-172800), method: "manual" },
            { course_code: "BIO101", course_title: "Introduction to Biology", recorded_at: at(-259200), method: "self" },
          ],
        };
      }

      /* --- lecturer ------------------------------------------------------ */
      if (path === "/api/lecturer/courses") {
        if (state === "no-courses" || state === "empty") return { courses: [] };
        return { courses: COURSES };
      }
      if (path === "/api/lecturer/sessions" && method === "GET") {
        if (state === "no-sessions" || state === "empty") return { sessions: [] };
        const courseId = Number(url.searchParams.get("course_id") || 0);
        const list = courseId ? SESSIONS.filter((item) => item.course_id === courseId) : SESSIONS;
        return { sessions: list.map((item) => ({ ...item })) };
      }
      if (path === "/api/lecturer/sessions" && method === "POST") {
        const course = COURSES.find((item) => item.id === Number(body?.course_id)) || COURSES[0];
        const existing = SESSIONS.find((item) => item.status === "open" && item.course_id === course.id);
        const session =
          existing ||
          {
            id: 1,
            course_id: course.id,
            course_code: course.code,
            course_title: course.title,
            status: "open",
            started_at: iso(Date.now()),
            expires_at: at((body?.duration_minutes || 10) * 60),
            checked_in_count: 0,
            enrolled_count: course.enrolled_count,
            rejected_count: 0,
            head_count: null,
            token: "mock-session-token",
          };
        if (!existing) SESSIONS = [session, ...SESSIONS];
        return sessionSummary(session);
      }
      if (path === "/api/lecturer/dashboard-stats") {
        return { sessions_this_week: 6, average_attendance_pct: 87, enrolled_total: 434 };
      }

      const liveMatch = path.match(/^\/api\/lecturer\/sessions\/(\d+)\/live$/);
      if (liveMatch) {
        const id = Number(liveMatch[1]);
        const session = SESSIONS.find((item) => item.id === id);
        if (!session) fail("SESSION_NOT_FOUND", 404);
        const roster = ROSTERS[session.course_id] || [];
        const limit = session.checked_in_count;
        return {
          id: session.id,
          course_code: session.course_code,
          course_title: session.course_title,
          status: session.status,
          started_at: session.started_at,
          expires_at: session.expires_at,
          enrolled_count: session.enrolled_count,
          checked_in_count: limit,
          rejected_count: session.rejected_count,
          rotate_seconds: 30,
          head_count: session.head_count,
          check_ins: roster.slice(0, Math.min(limit, 30)).map((student, index) => ({
            name: student.name,
            matric_no: student.matric_no,
            recorded_at: at(-index * 17 - 12),
          })),
          attend_path: `/attend?t=${session.token}`,
        };
      }

      const challengeMatch = path.match(/^\/api\/lecturer\/sessions\/(\d+)\/challenge$/);
      if (challengeMatch) {
        const id = Number(challengeMatch[1]);
        const session = SESSIONS.find((item) => item.id === id);
        if (!session) fail("SESSION_NOT_FOUND", 404);
        if (session.status !== "open") fail("SESSION_CLOSED", 410);
        return currentChallenge();
      }

      const closeMatch = path.match(/^\/api\/lecturer\/sessions\/(\d+)\/close$/);
      if (closeMatch) {
        const id = Number(closeMatch[1]);
        const session = SESSIONS.find((item) => item.id === id);
        if (!session) fail("SESSION_NOT_FOUND", 404);
        session.status = "closed";
        session.closed_at = iso(Date.now());
        session.head_count = body?.head_count ?? session.head_count;
        return sessionSummary(session);
      }

      const rosterMatch = path.match(/^\/api\/lecturer\/sessions\/(\d+)\/roster$/);
      if (rosterMatch) {
        const id = Number(rosterMatch[1]);
        const session = SESSIONS.find((item) => item.id === id);
        if (!session) fail("SESSION_NOT_FOUND", 404);
        return { students: ROSTERS[session.course_id] || [] };
      }

      const reportMatch = path.match(/^\/api\/lecturer\/sessions\/(\d+)\/report$/);
      if (reportMatch) {
        const id = Number(reportMatch[1]);
        const session = SESSIONS.find((item) => item.id === id);
        if (!session) fail("SESSION_NOT_FOUND", 404);
        return reportFor(session, state);
      }

      const markMatch = path.match(/^\/api\/lecturer\/sessions\/(\d+)\/attendance$/);
      if (markMatch) {
        return {
          student_name: "Bola Adeyemi",
          matric_no: body?.matric_no || "21/0456",
          recorded_at: iso(Date.now()),
          reason: body?.reason || "",
        };
      }

      if (path === "/api/lecturer/sessions/1/export.csv" || path.endsWith("/export.csv")) {
        return { ok: true };
      }

      if (path.match(/^\/api\/lecturer\/courses\/\d+\/enroll-csv$/)) {
        if (state === "result") {
          return {
            added: 44,
            already_enrolled: 3,
            problems: [
              { line: 12, reason: "Matric number is missing" },
              { line: 19, reason: "Student name is missing" },
            ],
          };
        }
        const lines = String(body?.content || "").split(/\r?\n/).filter(Boolean);
        return { added: Math.max(0, lines.length - 1), already_enrolled: 0, problems: [] };
      }

      fail("NOT_FOUND", 404);
    },
  };
}
