# UI decisions and deviations

The PNGs in `designs/` are the visual source of truth. This file records the
places where the implementation had to choose, the explicit deviations from the
designs, and the remaining visual gaps. `DESIGN_MAP.md` maps every design file to
its page and states.

## Product and copy

1. **No device-binding screen.** The "Only one check-in per device" concept in the
   design pack is not built. There is no fingerprint, device or BLE feature in the
   UI, the API or the database.
2. **Presence wording.** The success ticket says "Verified on classroom network".
   Nothing in the UI claims that physical presence was verified.
3. **Sidebar account chip.** Shows the lecturer's full name and the word
   "Lecturer", as required; there is no department field in the data model.
4. **Greeting.** The design says "Good morning, Dr. Okoro". The data model only has
   a full name, so the greeting uses the full name ("Good evening, Dr. Chinedu
   Okoro"). Removing a surname would need a data change; deriving one from a name
   string is unreliable.
5. **Close modal head count.** Added "How many people are in the room?
   (Optional)" with the hint "Used to flag gaps in the report." It is stored on the
   session, and the report shows one of two banners:
   - checked in higher: warning, "Room count 38, checked in 42. 4 more check-ins
     than people in the room."
   - checked in lower: neutral, "Room count 45, checked in 42. 3 people in the room
     did not check in."
6. **Times.** All timestamps are formatted in `Africa/Lagos`, 12-hour, for example
   `8:04 AM`. The greeting is the only local-time calculation (device hour).
7. **Rotation copy.** "The code changes every N seconds" / "Changes in Ns" is
   driven by the API's `rotate_seconds`; 30 is only the server default, never a
   constant in the UI.

## Student check-in

8. **Rejected frames use the light header.** The ready and wrong-code designs have
   the dark identity header; the success and rejected designs show a plain light
   page with a dark logo. The attend page switches header treatment when a result
   frame is shown.
9. **One native input.** The four code cells are painted from a single real
   `<input inputmode="numeric" maxlength="4" autocomplete="off">`. It never
   auto-submits on the fourth digit. The primary button is pinned in the thumb
   zone and disabled until four digits exist.
10. **Wrong code** keeps the form, clears it, refocuses the input and announces the
    remaining attempts. The cells themselves are not left in an error state
    because the value has been cleared.
11. **Rate limited** starts a live countdown and keeps the button disabled until it
    reaches zero, then re-enables "Try again".
12. **No-token state** shows the design's scan-the-QR copy and a secondary "View my
    attendance" action.
13. **Attend link in the QR and on the projector.** The design shows `/attend`; the
    implementation prints the full absolute URL including the session token, since
    a phone camera needs the complete link. The token is the only way a phone can
    identify the session before signing in.
14. **Projector attend URL type size** is slightly smaller than the design so a
    full LAN URL with a long token still fits on one line at 1024–1920 widths.

## Lecturer screens

15. **Start card with an open session.** The card title becomes "Resume session"
    and shows the open session in the banner; starting is disabled until it is
    closed. The last course and duration are remembered in `localStorage` inside
    `try/catch` so private-mode failures are ignored.
16. **Course CSV upload** posts JSON `{content}` rather than multipart. The file is
    parsed in the browser for the row count and the template is generated client
    side. This avoids adding a multipart dependency to the offline stack.
17. **After a file is chosen or uploaded** the drop area is hidden; "Choose a
    different file" brings it back. Staying on one state at a time matches the
    design's upload card.
18. **Manual mark roster rules.** The combobox lists every enrolled row, but rows
    with no account yet are disabled ("Not registered yet"); marking present is an
    account-backed action. Already checked-in rows are also disabled. This state is
    not in the design pack and uses the standard combobox option styling.
19. **Recent sessions table.** The extra column-header row from the dashboard table
    was removed to match the design; the values are already labelled by context,
    and the stacked mobile rows have their own labels.
20. **Report metric band** gained a third "Manual marks" value (the spec asks for
    it); the design only shows checked-in and rejected. The band keeps the design's
    ring, dividers and type scale.
21. **Report actions** show "Mark someone present" next to "Export CSV" (spec
    requirement). The design only has the export action.
22. **Head-count banner** uses the standard info/warning banner component; no
    design exists for it.

## Projector

23. **Polling.** Live data every 3 s; the challenge every 10 s in the background,
    plus a local one-second tick from `seconds_remaining`. On a failed challenge
    fetch the digits become dashes, the tiles dim and "Connection lost. Retrying…"
    appears. No stale code is ever left on screen.
24. **Session timer** is amber under 60 seconds — never red. The code countdown bar
    turns amber for its last 5 seconds. The code tiles are never red.
25. **1024×768 behaviour.** At ≤1100 px the projector switches to a single column
    (code, QR, counter, names) and compacts spacing, QR size and the names list.
    Codes remain the largest element. At 1024×768 everything down to the names
    card fits, with the URL wrapping if the host name is long.
26. **Closed state** follows the dark projector style: large count, Export CSV,
    View report, Back to dashboard. It is not present in the design pack; the
    components and type come from the projector screens.

## System, themes, and general behaviour

27. **Themes.** Sign in, register hero, attend and the projector are always dark.
    The student, lecturer, course, report and system screens follow
    `prefers-color-scheme` through the dark token set. Status is never conveyed by
    colour alone: badges have text and dots, alerts have icons and headings.
28. **Not-found and unavailable screens.** A shared disc-and-rings system layout
    with one primary action each and no technical detail. `/not-found` is a pretty
    route; unknown routes return a 404 that renders the same page. These screens
    have no design source and are built from the same tokens.
29. **Mock mode.** `api.js` imports `mock.js` only when `?mock=1` is present. Real
    code paths never import mock data. QR rendering uses the vendored
    `qrcode-generator` ES module so reviews work fully offline.
30. **Registration fallback.** Success normally auto-signs in and redirects to the
    student home. If auto sign-in fails, the page falls back to `/login` with a
    banner instead of retrying silently.

## Follow-up features (added after the initial build)

31. **Insights live inside the session report.** Course trend, at-risk students
    and integrity signals are appended below the existing table instead of a new
    page. This keeps the design system intact and avoids a second navigation
    model. The last 12 sessions are shown, oldest to newest.
32. **At-risk threshold** is below 75% attendance across at least two recorded
    sessions. Students with no account or no sessions are not singled out.
33. **Integrity signals are deliberately neutral.** The report shows only counts
    (check-ins per network address, check-ins inside 15 seconds). It never prints
    the IP, never names a student, and says shared Wi-Fi can cause the pattern.
    This is not device binding and is not evidence of misconduct.
34. **Print / PDF uses the browser print dialog.** A dedicated print stylesheet
    removes actions, filters and tabs but keeps the totals, table, trend, at-risk
    list and history. No PDF library is added to the offline bundle.
35. **Extend** adds five minutes without a confirmation dialog; the projector
    header shows the action only while a session is open. **Reopen** is offered on
    the closed projector, starts a five-minute session and clears the old head
    count (the audit trail records the reopen).
36. **Corrections.** “Remove” on a checked-in row opens a reason modal; the check-in
    is deleted and an `unmarked` event records the student, lecturer and reason.
    The action is hidden in mock mode because it mutates a real session.
37. **Security.** Cookie-authenticated mutations now reject foreign origins and
    `Sec-Fetch-Site: cross-site`; responses carry a self-only CSP and hardening
    headers. `launch.py` persists a random secret, and diagnostics reports
    whether the default is still in use. See `SECURITY.md`.
38. **SQLite runs in WAL mode with a 20-second busy timeout.** The 300-student
    burst test failed with lock timeouts before this; it now completes 300/300.
    The test and the operational scripts live in `scripts/` and `app/diagnostics.py`.

## Remaining visual differences

These are known and intentional after the screenshot pass:

- **Projector code tiles below 1100 px** are landscape (wider than tall) because
  four cells fill the available width; the design's portrait tiles assume the
  two-column desktop layout.
- **Login/register mobile** show the logo with the small wordmark at the top and
  the large hero wordmark below it. The desktop cover uses the same repetition;
  the mobile composition keeps both because no mobile auth design was supplied.
- **Report mobile** stacks the header actions, metric band and filters; the
  desktop design has no mobile variant. Search and the manual action come before
  the table by design.
- **Student home, course upload, success/closed projector screens, and system
  screens** have no direct PNG in the pack. They use the tokens, measurements and
  components from the supplied screens; details are documented in `DESIGN_MAP.md`.
- **Mock fixtures** repeat seeded names with middle initials beyond the first 16
  entries so a 300-row roster stays visually realistic; real data is unique.
- **Head-count and manual-mark additions** shift the report content down compared
  with the design. No existing element was removed to make room.
