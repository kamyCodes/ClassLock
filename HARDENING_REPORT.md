# ClassLock Hardening and Verification Report

This running report records the hardening and verification pass on ClassLock (`c:\Users\Kamy\ClassLock`).

---

## Phase 0: Verify the Build

### 1. Full Test Suite Run
- **Command**: `python -m pytest tests/ -v 2>&1`
- **Output / Result**:
  ```text
  collected 47 items
  tests\test_attend.py ...............                                     [ 31%]
  tests\test_auth.py ........                                              [ 48%]
  tests\test_followups.py ........                                         [ 65%]
  tests\test_lecturer.py ............                                      [ 91%]
  tests\test_routes.py ....                                                [100%]
  ============================= 47 passed in 51.64s =============================
  ```
- **Status**: PASSED (47 of 47 tests passed).

### 2. Server Startup Import Check
- **Command**: `python -c "from app.main import app; print('OK')"`
- **Output / Result**:
  ```text
  OK
  ```
- **Status**: PASSED.

### 3. Half-Written Code & Asset Scan
- Scanned for `TODO` and `FIXME` comments across `app/`, `tests/`, `scripts/`, `launch.py`: 0 found.
- Scanned Python AST across codebase for empty functions or syntax errors: 0 found.
- Scanned offline assets using `python scripts/check_offline.py`: OK — 39 files scanned, no external runtime references.
- Verified all HTML static asset references (`src` and `href`): 0 missing assets.
- Verified all client-side API endpoints called from JavaScript against registered FastAPI routes: 31 endpoints found in JS, all 31 matched registered FastAPI route patterns.
- **Status**: PASSED.

### 4. Beyond Spec Features
The following features present in the codebase go beyond the minimal core spec (LAN attendance session with rotating 4-digit code and QR code):
- **Course Insights and Analytics** (`app/insights.py`):
  - 12-session historical attendance percentage trends (`trend`).
  - At-risk student identification (< 75% attendance rate) across sessions (`at_risk`).
  - Neutral integrity signals: IP clustering (>= 3 check-ins from same IP) and burst check-in detection (check-ins within 15 seconds).
- **Attendance Record Striking / Override** (`app/api/lecturer.py`):
  - Manual student marking with reason (`POST /api/lecturer/sessions/{session_id}/attendance`).
  - Attendance record removal / unmarking with reason (`DELETE /api/lecturer/sessions/{session_id}/attendance/{student_id}`).
- **Session Lifecycle Controls**:
  - Session extension (`POST /api/lecturer/sessions/{session_id}/extend`).
  - Session reopening (`POST /api/lecturer/sessions/{session_id}/reopen`).
  - Physical room head count recording and comparison banner (`attendance_sessions.head_count`).
- **Bulk Student Enrollment**:
  - CSV roster import (`POST /api/lecturer/courses/{course_id}/enroll-csv`).
- **Lecturer Dashboard Aggregates**:
  - Weekly session count, average attendance %, total enrolled (`GET /api/lecturer/dashboard-stats`).
- **Student Dashboard History & Overview**:
  - Student course attendance rate overview (`GET /api/student/courses`).
  - Student attendance history log (`GET /api/student/history`).
- **Mock Mode System**:
  - UI mock state preview via `?mock=1&state=...` with fixtures.

### Changes Made
- None required in Phase 0.

### Unverified / Failing
- None in Phase 0.
