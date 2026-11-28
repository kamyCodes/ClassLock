# ClassLock

**Presence before permission.** A LAN-only attendance system that works with no
internet connection. A lecturer starts a session, the projector shows a rotating
four-digit code and a QR code, and students on the classroom Wi-Fi scan, sign in
and enter the code.

The UI is static HTML, CSS and vanilla ES modules served by FastAPI. There is no
build step, framework, CDN or runtime request to any host except this server.
Fonts (Sora, Inter, JetBrains Mono) are self-hosted under `app/static/shared/fonts`.

## Quick start

```bash
python -m pip install -r requirements.txt
python -m app.seed --reset
python launch.py
```

`launch.py` picks the LAN address, prints the phone URL, opens the dashboard and
stores a random `SECRET_KEY` in `.classlock_secret` (gitignored). For a manual
start, use `python -m uvicorn app.main:app --host 0.0.0.0 --port 8000`.

Open <http://localhost:8000/login>. For classroom use, find the laptop's LAN
address (`ipconfig` / `ip addr`), open `http://<lan-ip>:8000` on a phone connected
to the same Wi-Fi, and allow TCP port 8000 through the host firewall.

Demo data from the seed:

| Role | Sign in with | Password |
| --- | --- | --- |
| Lecturer (Dr. Chinedu Okoro) | `okoro@classlock.local` | `lecturer1234` |
| Students, BIO101 roster | matric `21/1001` … `21/1048` | `student1234` |
| Unregistered roster entry | `21/0123` (Ada Obi) | register it yourself |

There are three courses: BIO101 (48 enrolled), CHM102 (300) and PHY103 (86).
`python -m app.seed --reset` replaces the database with this demo data.

## Configuration

All settings come from environment variables; defaults are in `app/config.py`.

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_PATH` | `app/classlock.db` | SQLite file |
| `SECRET_KEY` | dev value | challenge HMAC and session hashing — set a long random value in production |
| `SESSION_DEFAULT_MINUTES` | `3` | default session length |
| `CHALLENGE_ROTATE_SECONDS` | `30` | code rotation window (minimum 5) |
| `CHALLENGE_ACCEPT_PREVIOUS` | `true` | accept the previous window too |
| `CHALLENGE_MAX_ATTEMPTS` | `5` | wrong codes before the session locks the student out |
| `LOGIN_MAX_ATTEMPTS` | `5` | failed sign-ins before a temporary lock |
| `LOGIN_LOCKOUT_SECONDS` | `300` | sign-in lock duration |
| `AUTH_SESSION_HOURS` | `12` | session cookie lifetime |
| `CLASSROOM_NETWORKS` | loopback + RFC1918 + link-local | comma-separated CIDRs allowed to check in |
| `ATTEND_RATE_LIMIT` / `ATTEND_RATE_WINDOW_SECONDS` | `15` / `60` | check-in attempts per IP |
| `SESSION_INFO_RATE_LIMIT` | `60` | session-info requests per IP |
| `ENROLL_MIN_PASSWORD_LENGTH` | `8` | minimum password length for registration |

If `SECRET_KEY` is unset, the server reads `.classlock_secret` created by
`launch.py`. Without either file it falls back to a development default; run
`python -m app.diagnostics` to check. Security controls and residual risks are in
[SECURITY.md](SECURITY.md).

For a room with windows or a projector visible from outside, the recommended
settings are:

```bash
SESSION_DEFAULT_MINUTES=3
CHALLENGE_ROTATE_SECONDS=15
CHALLENGE_ACCEPT_PREVIOUS=false
```

The UI reads `rotate_seconds` from the API, so the "changes every N seconds"
copy and countdown always follow this value.

## Manual LAN test script

Run this before a real class. The server is on the lecturer's laptop.

1. **Phone on classroom Wi-Fi.** Open `http://<lan-ip>:8000/login`. The page and
   fonts load with the Wi-Fi's internet connection turned off.
2. **Start a session.** Sign in as the lecturer, pick BIO101, choose a duration
   and press **Start attendance**. The projector shows four digits, a QR code,
   the attend URL, "Closes in …" and "3 rejected" (first run: 0).
3. **Check in.** Scan the QR on the phone, sign in as `21/1001` /
   `student1234`, type the four digits and press **Mark me present**. The success
   ticket shows BIO101, the Lagos time and the student's name; the projector count
   goes up within 3 seconds and the newest name is highlighted.
4. **Second attempt.** Open the same link again, enter the code: the page says
   **Already recorded** with the original time.
5. **Wrong code.** From a fresh student, enter four wrong digits three times:
   the banner shows the attempts left and the cells clear and refocus.
6. **Lock out.** Enter five wrong codes in one session: **Too many wrong codes.**
   stays for the rest of that session.
7. **Close.** On the projector press **Close attendance**, optionally enter the
   room count, and confirm. The closed screen shows the final count with Export
   CSV, View report and Back to dashboard.
8. **After close.** Enter the code from the student phone: **Attendance has
   closed.** with the "ask your lecturer" copy.
9. **Mobile data.** Turn the phone's Wi-Fi off and repeat the check-in. The page
   cannot reach the server (LAN-only); if the request is routed from another
   network, the UI shows **You're not on the classroom network.**
10. **Restart survival.** With the projector open, stop and restart uvicorn. The
    projector shows dimmed dashes and "Connection lost. Retrying…" for at most one
    poll, then fetches the current code again — it never keeps displaying the old
    digits. Because codes are derived from the session id and time window, the
    restarted server serves the same code for the current window.
11. **Report.** Open the report from the closed screen: ring and counts, rejected
    attempts with reason chips, search, manual marking, head-count banner when the
    room count differs.

Tests and checks:

```bash
python -m pytest                      # backend suite
python scripts/check_offline.py       # no external references / missing assets
npx playwright install chromium       # once, at development time
node scripts/smoke_real.mjs           # real end-to-end browser flow
node scripts/qa_screenshots.mjs       # mock-mode screenshots into /qa
QA_ONLY=attend,lecturer node scripts/qa_screenshots.mjs
python scripts/load_test.py           # 300 simultaneous check-ins
python -m app.diagnostics             # local database/server check
```

On the current machine the burst test completes 300/300 check-ins in ~3.7 s
(p50 2.2 s, p95 3.0 s) against a single uvicorn worker and SQLite in WAL mode.
Run it after changes to the write path.

`smoke_real.mjs` needs `python -m app.seed --reset` on a running server first.

## What a lecturer can do

- Start, extend (+5 minutes), close (with optional room count) and reopen a
  session. Every lifecycle action is written to the session history.
- Mark someone present, or remove a check-in with a required reason. Both appear
  in the report and the audit trail.
- Read a course-level trend, students below 75%, and neutral integrity signals
  (same-network clusters, tight bursts) in the report. Signals are review prompts,
  never proof.
- Print the report or save it as PDF with the browser's print dialog.

## Mock mode (design review)

Every page accepts `?mock=1`; the mock module is only imported when that flag is
present, so it never ships in the real request path. Add `&state=<name>` to force
a state, for example:

```
/login?mock=1&state=ACCOUNT_LOCKED
/attend?mock=1&t=mock&state=WRONG_CHALLENGE
/lecturer?mock=1&state=loading
/lecturer/session/1?mock=1&state=connection-lost
/lecturer/report?id=2&mock=1&state=rejected
```

Mock fixtures include a 300-student roster with long names and rotate a code
every 30 seconds. Screenshot coverage lives in `/qa` (generated, not required at
runtime).

## Layout

```
app/
  main.py            app factory, pretty routes, static mount
  api/               auth, student and lecturer JSON endpoints
  services.py        challenge windows, network checks, rate limits
  security.py        PBKDF2 passwords, session cookies
  seed.py            demo data
  static/
    pages/           one HTML + JS + CSS trio per screen
    shared/css/      tokens.css, components.css
    shared/js/       api, config, format, messages, mock, qr, ui
    shared/fonts/    self-hosted woff2
    shared/icons.svg inline sprite
tests/               pytest suite
scripts/             offline scanner, screenshot runner, end-to-end smoke
designs/             approved PNG exports
qa/                  generated screenshots and report.json
```

## Notes

- Times use `Africa/Lagos` in 12-hour format via `Intl.DateTimeFormat`; the
  greeting uses the device's local hour.
- The app has no device-binding feature and never claims to verify physical
  presence; the success card says "Verified on classroom network".
- No admin UI, no multi-classroom support, no analytics beyond the three
  dashboard tiles.
- The vendored QR encoder in `shared/js/vendor` is MIT licensed; see its NOTICE.
