# Changelog

All notable changes to this project are documented here.

---

## [Unreleased]

### Redesign

- Phase 3 Stage A: new public shell, landing, login, pending, suspended, and 404 pages with local Fraunces and Amiri fonts
- Indonesian-only interface: removed the language switch from public, member, and admin pages, removed the `/lang` route, and ignored the legacy language cookie
- Visual B full interface redesign: unified blue visual system across landing, login, pending, suspended, 404, member dashboard, progress, history, tilawah and murojaah logging/editing, community leaderboard, profile, and admin pages

### Changed

- Protect eligible missed days automatically with four monthly freeze credits,
  show streak controls on the daily dashboard, and return a credit when a
  reading replaces a frozen day
- Log submission accepts an explicit amount without start or end position, keeps visible start/end surah and ayah fields, supports half-page inputs, rejects start-after-end, same-position, and incomplete positions, and stores nullable ending positions safely
- Retired public program enrollment (`/enroll`) and admin enrollment management routes while preserving historical enrollment records

### Security

- Update Hono to 4.13.16 to address runtime dependency advisories
- Upgrade Hono to 4.13.13 and add a production dependency audit gate
- Add CSRF tokens and origin validation to state-changing requests
- Remove user data from inline admin confirmation handlers and validate display names
- Prevent self-demotion and last-super-admin demotion, and block suspended admin access
- Normalize session expiry and revoke other sessions on password change or reset
- Enforce role-based password minimums and require a password for admin-created accounts
- Clamp pagination input, block deletion of members with snapshots, and close the language-switch redirect
- Redact recipient addresses from scheduled job logs

### Engineering

- Added a Bun unit test suite, a CI workflow for typecheck, tests, and the Tailwind artifact, and a production dependency audit script
- Fixed the translation dictionary typing and form attribute types so `bunx tsc --noEmit` passes

### Documentation

- Added NOTICE documenting the project origin and the license status of inherited code
- Render the community name from `ORG_NAME` in UI copy instead of hardcoding it
- Refreshed README with a dashboard screenshot and current setup notes

---

## [1.4.0] — 2026-05-05

### Features

- Hadith reminders on landing page and dashboard: rotating authentic narrations from Bukhari and Muslim displayed to members
- Daily reminder email: leaderboard rank shown per recipient; hadith/verse rotates per send

### Bug Fixes

- Dashboard: replaced weak hadith with verified narrations (Bukhari 5033, Muslim 791)
- Hadith citations now include source reference numbers
- Email log admin: active email types hardcoded; inactivity_reminder label added

### Changed

- Auto-suspension removed: inactivity escalation policy (suspension warning at day 21, auto-suspend at day 28) has been removed; inactivity email is now a simple weekly nudge with no account action

---

## [1.3.0] — 2026-04-15

### Features

- Freeze credits shown in daily reminder email: when credits are available, a line appears below the streak indicating how many credits remain
- Monthly snapshot email: two new rows in personal stats — freeze credits remaining and days frozen this month
- Inactivity reminder email: sent to members with a daily target who have not logged any activity in 7-20 days; deduped per 7 days
- Suspension warning email: sent to all members inactive for 21-27 days with an explicit deadline and days remaining
- Auto-suspend: members with no activity for 28+ days are automatically suspended and notified via email; admin can manually unsuspend
- New systemd timers: quran-inactivity-reminder, quran-suspension-warning, quran-auto-suspend — all fire daily at 20:00 WIB

---

## [1.2.2] — 2026-04-15

### Bug Fixes

- Auto-calculate (pages): fixed false error when start and end positions are within the same juz; now uses per-surah Mushaf page lookup (standard 604-page Medina Mushaf) with inclusive page count
- Auto-calculate (juz): fixed false error when start and end are in the same juz; now uses inclusive juz count (diff + 1) consistent with pages logic
- Profile page: role and email no longer overlap on mobile; account info grid stacks to single column on small screens, role moved above email

---

## [1.2.0] — 2026-04-12

### Features

- Half-page logging: tilawah and murojaah logs now accept 0.5-page increments in pages mode, with auto-calculation of juz amount from start/end position
- Juz coverage map: visual 30-cell grid on the tilawah page showing which juz have been covered in the current month
- Streak freeze: every 7-day streak milestone earns 1 freeze credit; a credit can be spent to protect the streak on a missed day; frozen days display with an ice cube indicator

---

## [1.1.0] — 2026-04-06

### Features

- PWA: add manifest.json and installable support (manifest link, theme-color, Apple meta tags, 192/512 icons)
- Export personal log history (tilawah + murojaah, all-time) as CSV from the profile page
- Admin: bulk approve/reject pending enrollments with checkboxes, Select All, and confirmation prompt
- Admin enrollments page: status filter tabs (Pending/Approved/Rejected/All) and status badges per row

---

## [1.0.4] — 2026-04-06

### Bug Fixes

- Suspended users no longer receive daily reminder or monthly snapshot emails

---

## [1.0.3] — 2026-04-06

### Features

- Tilawah and murojaah log forms now include an optional starting position (surah + ayah)
- Starting position is pre-filled from the last log's ending position for convenience, fully editable
- Log list displays "Started at ... -> Ended at ..." when start position is present; falls back to "Ended at ..." for older logs
- DB: additive migration adds `start_surah`, `start_ayah`, `start_juz` (nullable) to both log tables

Closes #6

---

## [1.0.2] — 2026-04-03

### Features

- Streak now advances on any log activity, not only days where the daily target was fully met

### UI

- Replaced public leaderboard section on landing page with "Who Can Join" section
- How-to-join steps redesigned with large numbered indicators, no icons

---

## [1.0.1] — 2026-04-02

### Bug Fixes

- Suspended users no longer appear in the hafalan or activity leaderboard
- Users who have not set a daily target are excluded from both leaderboards

---

## [1.0.0] — 2026-03-31

First public release. Full-featured community Quran reading and memorization tracker.

### Core features
- Tilawah and murojaah daily logging with surah/ayah endpoint tracking
- Daily targets per user, per-entry cap of 30 juz, daily cap tied to target
- Monthly leaderboard: Tilawah×10 + Murojaah×7 + Khatam×300 scoring
- Khatam detection with 30-juz cycle boundary plausibility check and once-per-day dedup
- Juz/pages dual input mode (20 pages = 1 juz, Medina Mushaf standard)
- Streak tracking with milestone emails (7, 30, 100 days) and broken streak display
- Monthly leaderboard snapshots (archived, browsable by month)
- 1-year rolling activity graph on dashboard

### Auth and users
- Google OAuth 2.0 + email/password login
- Role system: pending, member, admin, super_admin
- Admin approval flow for new members
- Suspend/unsuspend without data loss
- Profile page: display name, avatar, password change

### Admin panel
- Member list with search, role filter, pagination
- Member detail: stats, khatam history, log history with pagination
- Dedicated edit user page
- Enrollment form submissions viewer
- Email log with resend for failed emails

### Email system
- Welcome, approval, rejection, role change, suspend/unsuspend emails
- Khatam congrats email
- Streak milestone email
- Overtaken notification (when a member's score is passed on the leaderboard)
- Daily reminder (skips users who met both targets; nudges users without a target)
- Monthly snapshot email with personal summary
- All sends logged to `email_log` table; failures visible in admin panel

### Landing page
- Public landing with live leaderboard preview (top 20), community stats
- About the Program section (scoring explanation, juz/pages system)
- Rotating Fastabiqul Khoirot verses
- i18n: English and Indonesian

### Security
- Login rate limiting (5 attempts, 30-minute lockout)
- Session invalidation on Google OAuth account binding
- Brute-force protection with per-IP counters
- Input validation and parameterized queries throughout
- `private/` directory for internal docs, excluded from repo

### Public enrollment
- `/enroll` form: collects name, DOB, gender, WhatsApp, address, program type, Quran level, wali info
- Rate limited (3 submissions/hour/IP)
- Admin review at `/admin/enrollments`

### Performance and infrastructure
- Tailwind compiled CSS (no Play CDN in production)
- Plus Jakarta Sans self-hosted (no Google Fonts dependency)
- WAL mode with tuned autocheckpoint
- PM2 and systemd deploy configs included
- Nginx reverse proxy example config included

---

## [0.1.0] — 2025 (private)

Initial private deployment. Imported and adapted from
[mgilank/Quran-Tahfiz-Tracker](https://github.com/mgilank/Quran-Tahfiz-Tracker).
Added tilawah/murojaah logging, email system, leaderboard scoring, and
community features for internal use.
