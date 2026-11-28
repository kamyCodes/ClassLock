/**
 * Visual QA: screenshots every page and state in mock mode at the design sizes.
 *
 *   node scripts/qa_screenshots.mjs            # full matrix
 *   QA_ONLY=login,attend node scripts/qa_screenshots.mjs
 *
 * Output: /qa/<page>--<state>--<width>x<height>.png plus /qa/report.json
 */
import { chromium } from "playwright";
import { mkdir, writeFile } from "node:fs/promises";

const BASE = process.env.BASE_URL || "http://127.0.0.1:8000";
const ONLY = (process.env.QA_ONLY || "").split(",").filter(Boolean);
const OUT = "qa";

const SIZES = [
  { width: 390, height: 844, tag: "390x844" },
  { width: 360, height: 740, tag: "360x740" },
  { width: 1440, height: 900, tag: "1440x900" },
  { width: 1920, height: 1080, tag: "1920x1080" },
  { width: 1366, height: 768, tag: "1366x768" },
  { width: 1024, height: 768, tag: "1024x768" },
];

const pages = [
  {
    name: "login",
    path: "/login",
    fullPage: false,
    states: [
      ["default", ""],
      ["submitting", "state=submitting"],
      ["bad-credentials", "state=BAD_CREDENTIALS"],
      ["account-locked", "state=ACCOUNT_LOCKED"],
      ["offline", "state=offline"],
      ["next-attend", "next=%2Fattend"],
    ],
  },
  {
    name: "register",
    path: "/register",
    fullPage: false,
    states: [
      ["default", ""],
      ["roster-not-found", "state=ROSTER_NOT_FOUND"],
      ["already-registered", "state=ALREADY_REGISTERED"],
      ["weak-password", "state=WEAK_PASSWORD"],
      ["success", "state=success"],
    ],
  },
  {
    name: "attend",
    path: "/attend",
    fullPage: false,
    states: [
      ["ready", "t=mock"],
      ["partial", "t=mock&state=partial"],
      ["filled", "t=mock&state=filled"],
      ["submitting", "t=mock&state=submitting"],
      ["success", "t=mock&state=success"],
      ["already-recorded", "t=mock&state=ALREADY_RECORDED"],
      ["wrong-code", "t=mock&state=WRONG_CHALLENGE"],
      ["not-on-network", "t=mock&state=NOT_ON_CLASSROOM_NETWORK"],
      ["session-not-found", "t=mock&state=SESSION_NOT_FOUND"],
      ["session-expired", "t=mock&state=SESSION_EXPIRED"],
      ["session-closed", "t=mock&state=SESSION_CLOSED"],
      ["not-enrolled", "t=mock&state=NOT_ENROLLED"],
      ["locked-out", "t=mock&state=LOCKED_OUT_SESSION"],
      ["rate-limited", "t=mock&state=RATE_LIMITED"],
      ["offline", "t=mock&state=offline"],
      ["no-token", "state=no-token"],
    ],
  },
  {
    name: "student",
    path: "/student",
    fullPage: true,
    states: [
      ["default", ""],
      ["loading", "state=loading"],
      ["empty-courses", "state=empty-courses"],
      ["empty-history", "state=empty-history"],
    ],
  },
  {
    name: "lecturer",
    path: "/lecturer",
    fullPage: true,
    states: [
      ["default", ""],
      ["loading", "state=loading"],
      ["no-courses", "state=no-courses"],
      ["no-sessions", "state=no-sessions"],
    ],
  },
  {
    name: "course",
    path: "/lecturer/course",
    fullPage: true,
    states: [
      ["default", "id=1"],
      ["drag-over", "id=1&state=drag"],
      ["chosen", "id=1&state=chosen"],
      ["result", "id=1&state=result"],
      ["error", "id=1&state=error"],
      ["loading", "id=1&state=loading"],
    ],
  },
  {
    name: "session",
    path: "/lecturer/session/1",
    fullPage: false,
    states: [
      ["live", ""],
      ["connection-lost", "state=connection-lost"],
      ["closed", "state=closed"],
      ["close-modal", "state=modal"],
      ["loading", "state=loading"],
    ],
  },
  {
    name: "session-not-found",
    path: "/lecturer/session/999",
    fullPage: false,
    states: [["not-found", ""]],
  },
  {
    name: "report",
    path: "/lecturer/report",
    fullPage: true,
    states: [
      ["checked-in", "id=2"],
      ["rejected", "id=2&state=rejected"],
      ["manual-modal", "id=2&state=manual"],
      ["empty", "id=2&state=empty"],
      ["head-count-high", "id=2&state=head-count-high"],
      ["head-count-low", "id=2&state=head-count-low"],
      ["loading", "id=2&state=loading"],
    ],
  },
  {
    name: "system",
    path: "/not-found",
    fullPage: false,
    states: [
      ["not-found", ""],
      ["unavailable", "state=unavailable"],
      ["offline", "state=offline"],
    ],
  },
  {
    name: "components",
    path: "/components",
    fullPage: true,
    states: [["default", ""]],
  },
];

function urlFor(page, stateQuery) {
  const query = ["mock=1", stateQuery].filter(Boolean).join("&");
  return `${BASE}${page.path}?${query}`;
}

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch();
const report = { generatedAt: new Date().toISOString(), base: BASE, shots: [], issues: [] };

for (const pageDef of pages) {
  if (ONLY.length && !ONLY.includes(pageDef.name)) continue;
  const page = await browser.newPage({ viewport: SIZES[0] });
  const consoleErrors = [];
  page.on("pageerror", (error) => consoleErrors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(`console: ${message.text()}`);
  });

  for (const [stateName, query] of pageDef.states) {
    for (const size of SIZES) {
      const errorsBefore = consoleErrors.length;
      await page.setViewportSize({ width: size.width, height: size.height });
      const url = urlFor(pageDef, query);
      try {
        await page.goto(url, { waitUntil: "load", timeout: 20000 });
        await page.evaluate(() => document.fonts.ready);
        await page.waitForTimeout(stateName.includes("submitting") ? 600 : 650);
        const name = `${pageDef.name}--${stateName}--${size.tag}.png`;
        await page.screenshot({
          path: `${OUT}/${name}`,
          fullPage: pageDef.fullPage && size.width >= 1024,
        });
        report.shots.push({ page: pageDef.name, state: stateName, size: size.tag, file: name });
      } catch (error) {
        report.issues.push({ page: pageDef.name, state: stateName, size: size.tag, error: error.message });
      }
      const fresh = consoleErrors.slice(errorsBefore);
      if (fresh.length) {
        report.issues.push({ page: pageDef.name, state: stateName, size: size.tag, console: fresh });
      }
    }
  }
  await page.close();
}

await browser.close();
await writeFile(`${OUT}/report.json`, JSON.stringify(report, null, 2));
console.log(`Screenshots: ${report.shots.length}; issues: ${report.issues.length}`);
for (const issue of report.issues.slice(0, 20)) console.log(JSON.stringify(issue));
process.exit(report.issues.some((issue) => issue.console || issue.error) ? 1 : 0);
