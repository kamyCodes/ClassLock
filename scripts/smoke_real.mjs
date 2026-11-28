/**
 * End-to-end smoke test against the real FastAPI app (no mock mode).
 * Creates a session, checks a student in, verifies already-recorded and closed
 * states, and closes the session from the projector.
 *
 *   python -m app.seed --reset
 *   python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
 *   node scripts/smoke_real.mjs
 */
import { chromium } from "playwright";

const BASE = process.env.BASE_URL || "http://127.0.0.1:8000";
const results = [];
const pass = (name) => results.push({ name, ok: true });
const fail = (name, why) => results.push({ name, ok: false, why });

const browser = await chromium.launch();

try {
  const lecturer = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const lp = await lecturer.newPage();
  await lp.goto(`${BASE}/login`, { waitUntil: "load" });
  await lp.fill("#identifier", "okoro@classlock.local");
  await lp.fill("#password", "lecturer1234");
  await lp.click("#login-submit");
  await lp.waitForURL("**/lecturer", { timeout: 15000 });
  pass("lecturer signs in");

  await lp.getByRole("button", { name: /BIO101/ }).first().click();
  await lp.click("#start-button");
  await lp.waitForURL(/\/lecturer\/session\/\d+$/, { timeout: 10000 });
  await lp.waitForSelector(".proj__digit");
  const code = (await lp.locator(".proj__digit").allInnerTexts()).join("").trim();
  if (!/^\d{4}$/.test(code)) throw new Error(`projector code not readable: ${code}`);
  pass("lecturer starts a session with a 4-digit code");

  const attendUrl = (await lp.locator("#attend-url").innerText()).trim();
  pass("projector shows the attend URL");

  await lp.click("#extend-button");
  await lp.waitForFunction(() => document.body.innerText.includes("extended by 5 minutes"), null, {
    timeout: 5000,
  });
  pass("lecturer extends a live session");

  const student = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const sp = await student.newPage();
  await sp.goto(attendUrl, { waitUntil: "load" });
  await sp.waitForURL("**/login**", { timeout: 8000 });
  await sp.fill("#identifier", "21/1001");
  await sp.fill("#password", "student1234");
  await sp.click("#login-submit");
  await sp.waitForURL("**/attend**", { timeout: 15000 });
  await sp.waitForSelector("#code");
  pass("student signs in and returns to the attend link");

  await sp.fill("#code", code);
  await sp.click("#attend-action");
  await sp.waitForFunction(() => document.body.innerText.includes("marked present"), null, {
    timeout: 10000,
  });
  pass("student checks in and sees the success ticket");

  await sp.goto(attendUrl, { waitUntil: "load" });
  await sp.waitForSelector("#code");
  await sp.fill("#code", code);
  await sp.click("#attend-action");
  await sp.waitForFunction(() => document.body.innerText.includes("Already recorded"), null, {
    timeout: 10000,
  });
  pass("second attempt shows already recorded");

  await lp.click("#close-button");
  await lp.waitForSelector("#close-modal:not([hidden])");
  await lp.fill("#head-count", "45");
  await lp.click("#confirm-close");
  await lp.waitForSelector("#closed:not([hidden])", { timeout: 10000 });
  const sessionId = new URL(lp.url()).pathname.split("/").pop();
  pass("projector closes the session and shows the final count");

  await lp.click("#reopen-button");
  await lp.waitForSelector(".proj__digit", { timeout: 10000 });
  pass("closed session can be reopened");
  await lp.click("#close-button");
  await lp.waitForSelector("#close-modal:not([hidden])");
  await lp.fill("#head-count", "45");
  await lp.click("#confirm-close");
  await lp.waitForSelector("#closed:not([hidden])", { timeout: 10000 });

  const cp = await lecturer.newPage();
  await cp.goto(`${BASE}/lecturer/course?id=1`, { waitUntil: "load" });
  await cp.setInputFiles("#file-input", {
    name: "extra-students.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("matric,name\n21/9999,Test Student\n"),
  });
  await cp.click("#upload-button");
  await cp.waitForSelector("#result:not([hidden])", { timeout: 10000 });
  await cp.waitForFunction(() => document.body.innerText.includes("Roster updated"), null, {
    timeout: 5000,
  });
  pass("course page uploads a CSV roster");

  await cp.goto(`${BASE}/lecturer/report?id=${sessionId}`, { waitUntil: "load" });
  await cp.click("#mark-button");
  await cp.fill("#student-search", "21/1002");
  await cp.waitForSelector("#student-list .combobox__option", { timeout: 5000 });
  await cp.click("#student-list .combobox__option");
  await cp.fill("#reason", "Added at the door");
  await cp.click("#mark-submit");
  await cp.waitForSelector(".toast", { timeout: 10000 });
  await cp.waitForFunction(() => document.body.innerText.includes("Ibrahim Etim"), null, {
    timeout: 5000,
  });
  pass("lecturer marks a student present from the report");

  await cp.locator(".row-remove").last().click();
  await cp.waitForSelector("#remove-modal:not([hidden])");
  await cp.fill("#remove-reason", "Marked the wrong student");
  await cp.click("#remove-submit");
  await cp.waitForFunction(() => document.body.innerText.includes("removed from this session"), null, {
    timeout: 10000,
  });
  pass("lecturer removes a check-in with a reason");
  if ((await cp.locator(".trend__row").count()) < 1) throw new Error("course trend missing");
  pass("report shows course insights and session history");

  await sp.goto(attendUrl, { waitUntil: "load" });
  await sp.waitForFunction(() => document.body.innerText.includes("Attendance has closed"), null, {
    timeout: 10000,
  });
  pass("check-in after closing shows attendance closed");

  const dashboard = await lp.goto(`${BASE}/lecturer`, { waitUntil: "load" });
  if (!dashboard) throw new Error("could not open dashboard");
  pass("lecturer dashboard loads after closing");

  const newcomer = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const np = await newcomer.newPage();
  await np.goto(`${BASE}/register`, { waitUntil: "load" });
  await np.fill("#course-code", "BIO101");
  await np.fill("#full-name", "Ada Obi");
  await np.fill("#matric", "21/0123");
  await np.fill("#register-password", "student1234");
  await np.click("#register-submit");
  await np.waitForURL("**/student**", { timeout: 15000 });
  pass("unregistered roster student creates an account and lands on their courses");
} catch (error) {
  fail("smoke flow", error.message);
} finally {
  await browser.close();
}

for (const result of results) {
  console.log(`${result.ok ? "PASS" : "FAIL"}  ${result.name}${result.why ? ` — ${result.why}` : ""}`);
}
const failed = results.filter((result) => !result.ok).length;
console.log(`\n${results.length - failed}/${results.length} checks passed`);
process.exit(failed ? 1 : 0);
