# Design map

Source of truth: `/designs` (PNG exports). Component-sheet pages are reference only.
Pages are served by FastAPI from `app/static/pages`; each page uses the shared
token/component layer in `app/static/shared`.

| Design file | HTML page | States shown |
| --- | --- | --- |
| `1 Cover.png` | `/login` (desktop split), `/register` | Brand lockup, tagline “Presence before permission.”, navy gradient + concentric rings, mono eyebrow. Used as the auth hero reference. |
| `3 Student ready.png` | `/attend` | Signed-in student header, course label, prompt, rotation copy, four filled code cells, pinned primary action. |
| `3 Student success.png` | `/attend` | Success ticket: green check disc with rings, “You’re marked present”, perforated divider, course/time/student rows, network chip, secondary action. |
| `4 Rejected wrong code.png` | `/attend` | Wrong code: amber code cells, inline warning with `attempts_left`, form retained. |
| `4 Rejected network.png` | `/attend` | `NOT_ON_CLASSROOM_NETWORK` disc + copy + “Try again” primary action. |
| `4 Rejected not enrolled.png` | `/attend` | `NOT_ENROLLED` disc + copy + “View my attendance”. |
| `4 Rejected locked out.png` | `/attend` | `LOCKED_OUT_SESSION` disc + copy + “View my attendance”. |
| `4 Rejected closed.png` | `/attend` | `SESSION_CLOSED`/`SESSION_EXPIRED` disc + copy + “View my attendance”. |
| `5 Lecturer dashboard.png` | `/lecturer` | Desktop shell, sidebar, greeting + date, open-session banner, dark “Start attendance” card with course rows and duration segmented control, recent sessions table, three stat tiles, account chip. |
| `5 Lecturer projector live.png` | `/lecturer/session/{id}` | Always-dark projector: header with exit/status/close, 4 oversized code tiles + rotation countdown, QR + URL, checked-in count, live names list with newest highlight. |
| `5 Lecturer close confirmation.png` | `/lecturer/session/{id}` | Modal over blurred projector: “Close attendance for …?”, consequence copy, “No, keep it open” / “Yes, close attendance”. |
| `5 Lecturer closed.png` | `/lecturer/session/{id}` | Closed projector: “Attendance closed”, big final count, Export CSV / View report / Back to dashboard. |
| `6 Session report.png` | `/lecturer/report?id=` | Back link, course title + Closed badge, Export CSV, metric band (ring + checked in of enrolled, rejected attempts), tabs, rejected table with reason chips. |

## Screens without a design (built from the same tokens)

| Page | Note |
| --- | --- |
| `/login` mobile | Navy hero block with logo + tagline, white form sheet. |
| `/register` | Same shell as login; roster-based signup. |
| `/student` | Mobile-first header, greeting, segmented Courses/History, course cards and attendance history; designed from the student screens’ header language. |
| `/lecturer/course?id=` | Desktop page with sidebar, upload dropzone, parsed-row summary, API result. |
| `/lecturer/report` (Checked in tab, manual modal, head-count banner, mobile rows) | Component-level extension of the report design. |
| System screens (`not-found`, `session-unavailable`, server unreachable) | Reuse the rejected-state disc-and-rings composition. |
| `/components` | Component gallery from the component sheet direction; reference only, not a product screen. |

## Measurements taken from the designs

- Mobile screens are 780×1688 → 390×844 CSS px. Content gutter 20px, primary
  action 56px tall pinned 28px above the bottom edge.
- Code cells: four equal cells, 12–14px gaps, ~22px radius, digits Sora 700,
  36px, cells 88px tall.
- Disc: 240px outer rings at 100% / 72%, core 56%, icon 40px.
- Ticket: 24px radius, 24–28px padding, dashed divider with punched notches.
- Lecturer dashboard is 2880×1800 → 1440×900 CSS px: 244px sidebar, 32px page
  gutter, 190px hero card, 300px stat column.
- Projector is 3840×2160 → 1920×1080 CSS px: 60px header, oversized code tiles
  (~215×370 CSS px each at 1920), QR 250px, names rail ~430px.
- Report is 1440×900: metric band 180px, tabs 44px, table rows 56px.

## Deliberate deviations recorded here for traceability

- The “Only one check-in per device” concept does not exist anywhere in the
  designs or the product; nothing was built for it.
- Attendance is described as “Verified on classroom network”, never as verified
  physical presence.
