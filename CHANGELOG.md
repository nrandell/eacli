# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.8.4] - 2026-12-29

### Fixed
- A waiting-list place is no longer a success: `book_and_verify` fails with `WAITLISTED`, and the backup script exits non-zero so the failure marker fires.
- Each MCP tool call now gives up after 150s (`EACLI_TOOL_TIMEOUT_MS`), closing its browser, instead of running past the client timeout. The "10 minutes" in 1.8.0 was the HTTP request-read limit and never bounded tool calls.
- The backup script limits each attempt to 8 minutes and tries every profile before retrying; the units allow 75 minutes.
- The HTTP MCP launcher no longer runs the env file as shell code; the server reads it itself.

## [1.8.3] - 2026-12-29

### Fixed
- `list_bookings` reported a waiting-list place as "Confirmed" when another household member was confirmed on the same class. Members now share an entry only when their status matches.
- The upcoming-panel fallback reports status "Unknown" instead of assuming "Confirmed".
- An ambiguous "already booked" reply reached by browsing is now checked against the bookings list too, not only one reached through a favourite.
- `bin/book-with-retry.sh` reported successful bookings as failed. It now uses `book-and-verify` and its exit code.

### Documentation
- The `/private_<token>` MCP path, which needs no `Authorization` header.

## [1.8.2] - 2026-12-29

### Fixed
- With two profiles configured, bookings went to whichever household member the portal last had selected (nick's login could book Hayley). The profile's own member is now selected first, and booking stops if the confirm page names someone else.

## [1.8.1] - 2026-12-29

### Fixed
- `cancel_booking` / `bookings cancel` now clicks the requested member's row. Household members share the same cancel link id, so the first match (possibly another member's booking) was cancelled.
- No fallback to another member's booking when the requested member has none.
- `confirmed` now means the booking has gone from Manage Bookings.

### Added
- Optional `time` (HH:MM) argument / `--time` option for two matching bookings on one day.

## [1.8.0] - 2026-12-29

### Changed
- Check and book use the QuickBook favourites route first (two attempts); Make a Booking browse runs only if that fails. The portal's "no available activities, or you are already booked" reply is now checked against the bookings list, so `alreadyBooked` and ALREADY_BOOKED mean the class is really held; browse runs only when it is not.
- Page navigation timeout 45s, four attempts spaced 10s, 30s and 60s. Click navigations wait up to 60s. HTTP MCP request limit 10 minutes.
- Site-select navigation waits for "commit" and then for the page's buttons.

### Added
- `book_and_verify` MCP tool and `book-and-verify` CLI command.
- `bin/backup-book.sh` and systemd units in `deploy/worker/` for the weekly 03:00 bookings.

## [Unreleased]

## [1.7.0] - 2026-11-10

### Added

- **Streamable HTTP MCP** — `npm run mcp:http` and `bin/run-mcp-http.sh` serve the same tools on `127.0.0.1:3333/mcp` so a remote agent can call them. Meant to run on the host that holds the Everyone Active login (oakclaw, or any other machine) and to be published with Tailscale Serve.
- **Bearer token** — `EACLI_MCP_TOKEN`. Required when binding off loopback. `GET /healthz` stays unauthenticated and returns no booking data.
- **One Playwright call at a time** — tool calls queue inside the process.
- **Service templates** — `deploy/eacli-mcp.service` (systemd) and `deploy/com.eacli.mcp.plist` (launchd). Paths are placeholders.

### Changed

- Dependency bumps within the current major: MCP SDK, Playwright, zod, tsx, `@types/node`. Express 5 is a direct dependency of the HTTP server. axios stays on 1.18 because 1.21’s types no longer match `axios-cookiejar-support` 3.

## [1.6.0] - 2026-07-11

### Added

- **Navigation retries** — `safeGoto` retries transient Chromium network failures (`ERR_NETWORK_CHANGED`, connection errors, timeouts) with backoff.
- **`NETWORK_ERROR` code** — Maps `net::ERR_*` failures with a short retry hint for agents.
- **Always-on run logs** — Each CLI/MCP command writes `.eacli-session/logs/<stamp>-<cmd>-<profile>.log` and mirrors to `last-run.log`. Failures also save `last-failure.html` / `last-failure.png`. JSON errors may include `logPath` and `artifacts`.
- **Progress on stderr** — `[eacli] …` phase lines so OpenClaw exec/poll tooling sees activity during long Playwright runs.
- **OpenClaw skill pack** — [skills/eacli/](skills/eacli/) (`SKILL.md` + references) and root [OPENCLAW.md](OPENCLAW.md).
- **Doctor diagnostics** — Reports last-run log, last-failure artifacts, and Playwright version.

### Changed

- Dependency bumps (Playwright, axios, MCP SDK, tsx, etc.; TypeScript stays on 6.x).
- Activity matching strips portal day/time suffixes and accepts spaced queries like `h I I t` when the list loads.
- Empty Group Exercise list throws a diagnostic error (URL/title + failure dump) instead of blank `Examples:`.
- MCP server instructions and activity param docs push compact names (`hiit`) and network retry guidance.
- Cursor skill is a thin pointer to `skills/eacli/`.

### Fixed

- Clearer post-mortems for OpenClaw booking hangs and network flakes that previously surfaced as `UNKNOWN` or empty activity-not-found messages.

## [1.5.0] - 2026-06-23

### Added

- **Multi-profile login (v1.5.0)** — Household members with separate Everyone Active credentials use `.eacli-profiles.json` (see `.eacli-profiles.example.json`). Per-profile sessions in `.eacli-session/auth-<key>.json`. CLI global `--profile`; `--member` auto-selects profile. Commands: `profiles list`, `login --profile <key>`.
- **Self-documenting agent integration** — [AGENTS.md](AGENTS.md) (repo root) and [docs/agents.md](docs/agents.md) as the canonical guide for OpenClaw, Cursor, and other MCP hosts. Cursor skill and Hermes doc now point here.

### Changed

- **`list_members` response (multi-profile)** — When two or more profiles are configured, returns `data.profiles` instead of `data.members`. Single-account `.env` behaviour unchanged (`data.members`). Agents must check which field is present.

### Fixed

- **`book_class` without member** — No longer rejects single-profile `.eacli-profiles.json` setups; only requires `member`/`profile` when `hasMultipleProfiles()`.
- **Profile name matching** — Member resolution uses profile key, full name, or first name only (surname-only queries like `randell` no longer match ambiguously).
- **Post-login verification** — Fails if portal display name cannot be read or does not match the profile (brittle by design).
- **Legacy session drift** — Migrating `.eacli-auth-state.json` copies to `auth-default.json` and deletes the legacy file; saves also remove stale legacy sessions.
- **list_bookings / cancel_booking missing confirmed sessions** — Everyone Active's Manage Bookings page now renders separate `gvBookings` tables per section (e.g. "Bookings on Waiting List" and "Confirmed bookings"). `parseManageBookings` previously read only the first table, so accounts with waitlisted classes saw incomplete lists (often a single session). The parser now iterates all tables; `status` reflects the section (`Confirmed` vs `Waiting List`). `cancel_booking` uses the same paged collector as `list_bookings`.

## [1.4.0] - 2026-06-02

### Fixed
- **Availability for secondary linked members (Hayley etc.)** — The portal often renders an "You're booking on behalf of ..." `.alert-warning` + empty sessions list when using QuickBook/favourite navigation for a non-primary selected member, even when bookable slots exist (visible via the Make-a-Booking browse path). This interacted badly with day-specific favourites chosen via `findFavourite` for natural-language dates like "next thursday". 
  - `openClassStatus` now broadens its existing "already booked" fallback to also trigger on 0 sessions + "on behalf of" (or "already booked") page messages *when the initial load used the favourite path*. Falls back to browse and surfaces real sessions (banner may still be present for awareness).
  - This makes `check_availability` (with explicit `--member "Full Name"`) reliably return slots for household members regardless of which nav path was preferred.
- **Booking confirmation diagnostics** — `book_class` / `book` now returns additional `confirmationDetails?` (short success/fail text extracted from final page) and `finalUrl?` on the result when available. The final page HTML is *always* saved to `.eacli-session/last-book-result.html` (not just under DEBUG) to aid post-mortems of `confirmed: false` cases (races, text variants, on-behalf flows). Success regex expanded with more common EA phrases ("has been booked", "your booking", etc.). Failure-like text is captured into details for the !confirmed path. CLI print now surfaces the details in the yellow warning.

### Changed
- Docs (SKILL.md, reference.md) + MCP server instructions now explicitly document the "on behalf of" / member-context quirk for secondary members, recommend explicit full member + precise DD/MM/YYYY dates, and reinforce post-`book_class` verification via `list_bookings`.
- Date parameter descriptions (schema + hints) updated to call out reliability preference for explicit dates on household accounts.
- Minor CLI output improvements in empty-availability cases to call out the known quirk when the banner is seen.

## [1.3.0] - 2026-05-22

### Breaking Changes

- **`list_bookings` / `bookings list` output** — The legacy singular `member` field has been **removed entirely**. Responses now only contain the `members` array for every booking, even when only one person is booked on a session. Any code or agents that read the old `member` field must be updated to use `members` instead (which will always be present and will contain one or more names).

### Changed

- Bumped version to 1.3.0 (this release focuses on cleaning up the output shape after the robustness work in 1.2.1).

## [1.2.1] - 2026-05-22

### Fixed

- **list_bookings for multi-member recurring classes** — Fixed incorrect attribution when the Manage Bookings grid only surfaces one household member for future instances of recurring Group Exercise classes (the original "single `member` + incomplete `members[]`" bug). The root causes were:
  - Brittle row selector in `parseManageBookings` that missed rows using non-standard classes or column layouts.
  - Deduplication logic (in both the collector and cross-context merging) that used `cancelQaId` as the primary key. Recurring bookings often share the same cancel ID / ActivityID across linked members, causing the second person's row to be dropped.
- **Robust collection strategy**:
  - `parseManageBookings` is now significantly more tolerant (any row containing a valid cancel link inside the gvBookings table).
  - New `collectManageBookingRows` follows GridView pagination.
  - `getBookings` now explicitly switches to each linked member and collects the full (paged) Manage Bookings view in that context before merging. This guarantees correct `members[]` arrays even when the grid content is member-context dependent or uses shared identifiers for recurring series.

### Changed

- Bumped version to 1.2.1.

## [1.2.0] - 2026-05-21

### Fixed

- **Multi-member MCP booking** — `book_class` for a second linked member no longer fails due to unreliable member switching, redundant slider clicks on the QuickBook path, or Chromium processes left open after Playwright errors (fixes [#1](https://github.com/nrandell/eacli/issues/1)).
- **Member switch verification** — `switchMember` skips the slider when the target is already selected, polls until the portal confirms selection, and waits for QuickBook to reload.
- **Browser cleanup** — MCP and CLI always close Playwright in a `finally` block, even when booking fails.

### Added

- Error codes `TIMEOUT` and `MEMBER_SWITCH_FAILED` for clearer agent handling.
- Unit tests and HTML fixtures for linked member parsing (`test/members.test.ts`).
- Hermes guide section for multi-member cron jobs.

## [1.1.0] - 2026-05-19

### Fixed

- **Multi-member booking attribution** — `list_bookings` / `bookings list` no longer reports both linked members on every class. The upcoming panel on member home often shows the same household list for each slider position; deduping by session and merging names caused false “both booked” results for agents (e.g. Hermes).

### Changed

- **Bookings source** — List bookings from **Manage Bookings** (`mrmViewMyBookings.aspx`), matching cancel flow, with an explicit member column per row.
- **JSON shape** — Each session includes a `members` array (who is booked). `member` is set only when exactly one person is on that class.
- **CLI output** — Bookings table shows a **Members** column when attribution is available.
- **MCP / agent docs** — Tool descriptions, server instructions, Hermes guide, and eacli skill updated to use `members` per session.

### Added

- Unit tests and HTML fixtures for Manage Bookings parsing and session grouping (`npm test`).

## [1.0.0] - 2026-05-19

### Added

- Initial release: CLI and MCP server for Everyone Active gym bookings (login, members, availability, book, cancel, favourites, doctor).
