# ClassLock security notes

ClassLock is a single-classroom LAN application. This is a short threat model for
that deployment, not a claim of institutional-grade security.

## What the controls are

- **Rotating classroom code.** Check-in requires a four-digit code derived from
  the session id, a rotation window and `SECRET_KEY` (HMAC-SHA256). Being on the
  classroom Wi-Fi is not enough.
- **Network check.** Check-in and session-info only accept addresses in
  `CLASSROOM_NETWORKS` (loopback and RFC1918 by default). This limits accidental
  use from mobile data; it does not identify a person.
- **Accounts.** Passwords use PBKDF2-SHA256 with per-user salts. Login failures
  are throttled per identifier and IP, and accounts lock temporarily.
- **Cookies.** Session cookies are `HttpOnly`, `SameSite=Lax`, and stored hashed
  in SQLite. Sign-out deletes the server-side session.
- **Same-origin mutations.** Any cookie-authenticated `POST`, `PUT`, `PATCH` or
  `DELETE` with a foreign `Origin`, or `Sec-Fetch-Site: cross-site`, is rejected
  with 403. This covers close, extend, reopen, manual mark, unmark, start and CSV.
- **Headers.** Responses send a restrictive CSP (`script-src 'self'`, no third
  party origins), `X-Frame-Options: DENY`, `nosniff`, `no-referrer` and a minimal
  permissions policy.
- **Audit trail.** Session start, extend, reopen, close, manual mark and unmark
  are recorded in `session_events` and shown in the report.
- **Offline by construction.** The shipped UI has no external hosts; the offline
  scanner fails the build if one is introduced.

## Residual risks

- **Same Wi-Fi is a weak boundary.** A student who knows the URL and has the
  current code can check in. The code is the real possession factor; the network
  check only reduces accidental exposure. Do not publish the attend link outside
  the room while a session is open.
- **Shared NAT.** Several students can share one IP. Network signals in the report
  are neutral review prompts, never proof.
- **HTTP on the LAN.** Traffic is not encrypted. Avoid using ClassLock over a
  public or untrusted network, and do not reuse a sensitive password.
- **Default secret.** Running without `SECRET_KEY` uses a development default.
  `python launch.py` generates and stores `.classlock_secret`; set `SECRET_KEY`
  explicitly if you manage the service yourself. `python -m app.diagnostics`
  reports whether the secret is configured.
- **Single lecturer account.** There is no role separation or co-lecturer support;
  anyone with the lecturer password can operate every course on that account.

## Before a real class

1. Run `python launch.py` (not a raw uvicorn command) so a random secret is used.
2. Keep the laptop's firewall profile on "private" and allow only the app port.
3. Turn off the projector or close the session as soon as check-in ends.
4. Export the CSV or print the report after class; back up the SQLite file.
5. Run `python -m app.diagnostics` if anything looks wrong.

Report security issues privately to the maintainer of this deployment. Do not
open a public issue containing a live token, secret or student data.
