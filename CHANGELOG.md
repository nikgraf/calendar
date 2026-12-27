# Changelog

Versions are bumped together across `package.json` files when a release is
worth a number (see docs/distribution.md → Versions). Entries summarize;
the design decisions behind them live in `docs/decisions.md`.

## Unreleased

Everything shipped since 0.1.0 is in `docs/decisions.md`, dated, until the
next numbered version.

- The Mac app updates itself from GitHub Releases: Maytide from the
  release of each version bump, and the new Maytide Beta (its own app,
  beside Maytide, with a Beta icon) from every desktop change on main.
  A new version downloads in the background and installs on the next
  quit, or at once with Restart on the "Update ready" card in the sidebar.
- Maytide keeps its data in `~/Library/Application Support/Maytide`.

## 0.1.0 — 2026-09-10

First numbered version. Everything up to here: Google Calendar day/week/
month with drag editing and recurring series, Google Tasks and Apple
Reminders in the all-day lane, invitees with device + Google contact
suggestions, on-device quick add / find-a-time / dictation, and the
sync-path fixes from the 2026-09 audit.
