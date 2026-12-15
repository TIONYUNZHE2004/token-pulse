# TokenPulse Code Audit — 2026-12-10

Scope: every tracked file at `de76fc7` (Rust core, React frontend, Tauri config, CI, docs).
Method: line-by-line read, plus the toolchain runs below. No Windows host was available, so Windows-only runtime behavior is reasoned from code, not observed.

Labels: **Fact** = verified by code or a tool run. **Inference** = reasoned from documented library or OS behavior, not reproduced here.

## Toolchain results

| Check | Result |
| :--- | :--- |
| `pnpm test` | 7/7 pass |
| `pnpm build` (tsc + vite) | Pass. One 760 kB JS chunk |
| `cargo test` (Linux) | 6/6 pass |
| `cargo clippy --all-targets` | 5 warnings, 0 errors |
| `pnpm audit --prod` | No known vulnerabilities |
| `pnpm audit` (incl. dev) | 2 critical + 3 moderate, all in the `vitest` chain (dev-only) |
| `cargo audit` | 1 vulnerability (RUSTSEC-2026-0459, SQLite), 4 "unmaintained" warnings |
| Secret scan of full git history | Nothing found |
| Network endpoints vs `SECURITY.md` | Match |

## High

### H1. Four settings toggles and per-plan alerts do nothing — Fact
- `launchAtLogin`, `notifyLowQuota`, `notifyRenewals`, `pauseWhenIdle`, and each plan's "Windows notification" / "Remind me" are saved but never read.
- No code calls the autostart or notification plugins (`grep` finds only `.plugin(...init())` in `src-tauri/src/lib.rs:543-547`).
- README and SECURITY.md advertise these features.
- Side effect: `store:default`, `autostart:default`, `notification:default` are granted to all three windows (`src-tauri/capabilities/default.json`) for no use. That is unneeded IPC surface.
- **Fix:** implement them (backend check after each poll + daily renewal check; `tauri_plugin_autostart::ManagerExt` on toggle), or hide the toggles and drop the plugins.

### H2. `Cargo.lock` is not committed — Fact
- `git ls-files` has no `Cargo.lock`; it is not ignored either.
- Every CI build resolves ~511 Rust crates fresh. `cargo test` in CI has no `--locked`.
- This contradicts README/SECURITY "dependencies are intentionally frozen".
- **Fix:** commit `src-tauri/Cargo.lock`; use `cargo test --locked` and `tauri build -- --locked` in CI.

### H3. Widget jumps back after a drag — Fact (code path), not run on Windows
1. User drags the widget. The `Moved` handler saves `widget_x/y` in the backend (`lib.rs:634-662`) but emits no `usage:updated`.
2. Every window still holds the old `widgetX/widgetY` in React state.
3. Any later settings change (skin, sound, opacity, …) sends `{...state.settings}` (`App.tsx:157`).
4. `save_settings` sees `widget_x` differ (`lib.rs:414-417`), calls `apply_widget_settings`, moves the widget back, and persists the stale position.
- **Fix:** emit `usage:updated` after the drag save, and/or make `save_settings` ignore `widget_x/y` from the frontend unless an explicit reset is requested.

### H4. Timed-out child processes are never killed — Fact (tokio semantics); leak frequency is Inference
- `run_local_silent` and `run_wsl_exec_as_user` wrap `output()` / `wait_with_output()` in `tokio::time::timeout` (`wsl.rs:103`, `wsl.rs:147`). The poller adds another 25 s timeout (`poller.rs:164`).
- Tokio's `Command` defaults to `kill_on_drop(false)`. A dropped future leaves the child running.
- A hung `agy` or `codex app-server` leaks one process per poll (every 1–10 min).
- **Fix:** `cmd.kill_on_drop(true)` in all three spawn helpers.

### H5. Diagnostics export leaks usernames and paths — Fact
- `get_sanitized_diagnostics` redacts `accountLabel`, source ids, paths and hints (`lib.rs:486-499`), but not `lastError`.
- `lastError` can hold `Failed to spawn C:\Users\<name>\...\agy.exe: ...` (`wsl.rs:138`) or raw CLI stderr (`google.rs:166-167`).
- README line 136 claims usernames are auto-redacted.
- **Fix:** run `redact_user_path` over `last_error` and `source_label`; add a test with a spawn-error string.

### H6. Bundled SQLite has a known CVE — Fact
- `cargo audit`: RUSTSEC-2026-0459 in `libsqlite3-sys 0.30.1` (via `rusqlite 0.32`). Patched in `libsqlite3-sys >= 0.39.0`.
- Exploitability is low: the DB is local and only holds rows the app writes (Inference).
- **Fix:** bump `rusqlite` to a release that pulls `libsqlite3-sys >= 0.39`.

## Medium

| # | Finding | Where | Label |
| :--- | :--- | :--- | :--- |
| M1 | `Command::new("codex")` on Windows resolves only `codex.exe`. An npm install ships `codex.cmd`, so the RPC fallback fails with "not available". | `providers/chatgpt.rs:389` | Inference |
| M2 | Codex app-server: stdin is closed right after the two requests, and no `initialized` notification is sent. The server may exit on EOF before answering id 2. Needs a test against a real `codex`. | `chatgpt.rs:383-394`, `wsl.rs:140-145` | Inference |
| M3 | "Open dashboard on tab X" from popover/widget is ignored. `setDashboardTab` updates the *calling* window's state; the dashboard window keeps its own tab. | `App.tsx:206-214`, `WidgetView.tsx` / `PopoverView.tsx` `onOpenDashboard('subscriptions'\|'connections')` | Fact |
| M4 | Every `usage:updated` carries the full 30-day history: at 180 s polls that is up to ~43,200 rows (3 providers × 480/day × 30), re-read from SQLite and sent to 3 windows. The opacity slider fires one save + emit per 2% step. | `poller.rs:47`, `DashboardView.tsx:932-943` | Fact (size is arithmetic) |
| M5 | `"csp": null`. Any injected script gets full IPC. React escaping keeps risk low today. | `tauri.conf.json:69` | Fact |
| M6 | "Custom days" billing cycle has no input for the day count, so it is always 30. | `SubscriptionDrawer.tsx:127` | Fact |
| M7 | Month-end drift: Jan 31 → Feb 28 → Mar 28 → … forever, in both Rust and TS. Keep the original anchor day. | `storage.rs:263`, `subscriptions.ts:291` | Fact |
| M8 | Plan labels are still hardcoded: ChatGPT RPC badge and group title "Business Team"; Claude env token and session key badge "Pro"; drawer options "Claude Pro" / "ChatGPT Team". | `chatgpt.rs:172-173,262,269`; `claude.rs:269,276`; `SubscriptionDrawer.tsx:72-73` | Fact |
| M9 | A new poll interval applies only after the current sleep ends (up to 10 min). Manual refresh can run in parallel with a scheduled poll, so CLIs are spawned twice. | `poller.rs:273-283`, `lib.rs:320-329` | Fact |

## Low

- **L1 — Fact.** UI errors are swallowed: `handleSaveSettings`, drawer save/delete and copy-diagnostics have no `catch`, so the user gets no toast. Delete has no confirmation.
- **L2 — Fact (header) / Inference (impact).** Claude requests send `User-Agent: claude-code/1.0.0` (`claude.rs:290`), which pretends to be the official client. It may break, or breach provider terms.
- **L3 — Fact.** CI actions are pinned by tag, not commit SHA. CI uses pnpm 11, but `package.json` has no `packageManager` field. The dev-only `vitest 3` chain has open advisories: upgrade to `vitest >= 4.1.12`.
- **L4 — Fact.** README says the Rust core is "~1,600 LOC". It is 3,403 lines.
- **L5 — Fact.** Dead code: `DiscoveryContext.app_data_dir`, `select_preferred_source`, `run_wsl_exec`. Plus 5 clippy warnings.
- **L6 — Fact.** All 3 webviews load one 760 kB JS bundle. Recharts is used only by the dashboard. Lazy-load the views.
- **L7 — Fact.** `App.tsx:104`: if the component unmounts before `listen()` resolves, the listener leaks.
- **L8 — Fact.** `monitor_contains_point` uses inclusive right/bottom edges (`lib.rs:74`), so a point on a shared edge matches 2 monitors.
- **L9 — Fact.** The "5-Hour Remaining Trend" chart silently uses the weekly value when the 5h value is null (`DashboardView.tsx:218`).
- **L10 — Fact.** Claude sources are sorted by `expiresAt`, so explicit overrides (`CLAUDE_CODE_OAUTH_TOKEN`, session key) sort last (`claude.rs:220-228`). The comparator re-reads credential files on every comparison.

## Test coverage gaps — Fact
There are 13 tests in total, all parser or date-math units. Nothing covers the poller (backoff, fallback order), auto-rollover, the settings and widget flows, or the Tauri commands. H3, H4, M3 and M7 would each be caught by a small test.

## Recommended order
1. H2 + H6 + L3: lockfile, SQLite bump, vitest bump. Mechanical, low risk.
2. H4 + H5: one-line `kill_on_drop` and redaction of `last_error`.
3. H3 + M3 + M4: settings and state sync between windows (one design change: the backend owns settings and emits on every change, and history is fetched only by the dashboard).
4. H1: implement or remove the dead toggles and plugins.
5. M1/M2: verify on a real Windows box with an npm-installed Codex.

---

# Update — 2026-12-11: display audit and date-tracking removal

Method: each view rendered in headless Chromium (browser preview, sample data), including a simulated stale Claude and a signed-out ChatGPT. Every displayed value was traced back to its source in code.

## Removed: renewal / expiry date tracking
Removed in full: the "Set date" badge, the Next Renewal tile, the Renewals tab, the plan editor drawer, the renewal readouts in the popover and widget footers, the "Renewal & expiry reminders" toggle, and the backend subscription commands, storage, auto-rollover and date math.
- The opener plugin served only the billing-portal links, so its crate, npm package and `opener:default` capability are gone too.
- An existing `subscriptions.json` in the app data folder is left on disk and ignored.
- This closes M6 and M7 above, and part of H1 (the renewal toggle and the per-plan alerts).

## Display bugs fixed in this change
| # | Was | Now |
| :--- | :--- | :--- |
| F1 | Sidebar "Synced …" used the payload build time, so it always said "Just now", even when no provider had synced for hours (`poller.rs:52`). | Shows the newest provider `lastSyncedAt`. |
| F2 | Stale, signed-out or rate-limited providers showed cached percentages exactly like live data. The only cue was a grey dial. | A status chip (Stale / Sign in / Rate limited / Not set up / Error) in the popover, HUD and dashboard. The dashboard also shows per-provider sync age. Deck and capsule dim the numbers and prefix the tooltip. |
| F3 | The widget gauge showed "FULL" when the reset time was unknown, even at 40%. | Shows "—". |
| F4 | The preview taskbar hardcoded "AG 56% · CL 24% · GPT 74%". | Computed from the current state. |
| F5 | Preview copy still said "Floating Pill". | Uses the current widget names. |
| F6 | The popover footer said "CLAUDE"; the widget said "CL". The popover showed no plan badge. | Short codes everywhere. The plan badge shows when there is no status chip. |

## Display issues still open
| # | Issue | Where | Label |
| :--- | :--- | :--- | :--- |
| D1 | History stores only the **first** quota group. Google AI's "Claude & GPT" pool is never recorded. | `storage.rs` `append_history` | Fact |
| D2 | Chart buckets keep the **last** sample per hour/day, not the lowest, so usage peaks disappear. | `DashboardView.tsx` `chartData` | Fact |
| D3 | "5-Hour Remaining Trend" silently plots the weekly value when 5h is missing. | same | Fact |
| D4 | The "12-week" cadence calendar has only 30 days of data, so the first ~8 weeks always read "No recorded usage". | `storage.rs` 30-day prune vs `UsageCadenceCalendar.tsx` | Fact |
| D5 | Claude's "account" line shows `rateLimitTier` from the credentials file, not an account. "Mask" swaps it for an email-shaped mask. | `claude.rs` discovery, Sources tab | Fact (field); its exact format is Inference |
| D6 | The per-provider "Test" button refreshes **all** providers. | Sources tab | Fact |
| D7 | The Micro Capsule tells providers apart by dot color only, with no text. | `WidgetView.tsx` capsule | Fact |
| D8 | Rounding: 99.6% shows "100% · Fully charged"; 0.4% shows "0%" in the empty style. | `QuotaDial.tsx`, `WidgetView.tsx` | Fact |
| D9 | Deck and capsule show Google AI's minimum across both pools, with no pool label. | `WidgetView.tsx` `summarizeProviderWindows` | Fact |
| D10 | ChatGPT plan badge/title still hardcoded "Business Team" on the RPC path (= M8). | `chatgpt.rs` | Fact |
| D11 | The preview mode switcher wraps and overlaps at viewports ≤ 1024 px wide (preview only). | `App.tsx` preview `Rocker` | Fact |
| D12 | "Open dashboard on tab X" from the popover or widget is ignored (= M3). | `App.tsx` | Fact |

---

# Update — 2026-12-11: fixes applied (history, labels, supply chain)

| ID | Status | Change |
| :--- | :--- | :--- |
| H2 | Fixed | `src-tauri/Cargo.lock` committed; CI runs `cargo test --locked`. |
| H4 | Fixed | `kill_on_drop(true)` on every spawned `wsl.exe`, `agy`, `codex` and `where`/`which`. |
| H5 | Fixed | Diagnostics redact usernames in paths and email addresses in `lastError`, `sourceLabel` and source labels. New unit test. |
| H6 | Fixed | `rusqlite` 0.32 → 0.44 (`libsqlite3-sys` 0.41). `cargo audit`: 0 vulnerabilities (4 "unmaintained" notices remain, with no fix available). |
| D1 | Fixed | History records **every** quota group (new `group_id` column, added automatically to existing databases). |
| D2 | Fixed | The chart plots the **lowest** value per hour/day across all groups and samples. |
| D3 | Fixed | The chart has an explicit 5-Hour / Weekly toggle; there is no silent fallback. |
| D4 | Fixed | The calendar shows 5 weeks, which covers the 30 days of retained history. |
| D5 | Fixed | The Claude account line shows the signed-in email from `~/.claude.json` (read-only), not the tier code. |
| D6 | Fixed | "Test" and "Use" re-sync only their own provider (new `refresh_provider` command). |
| D7 | Fixed | The Micro Capsule labels each provider (AG / CL / GPT) in its brand color. |
| M4 | Mitigated | `load_history` returns one row per provider, group and hour (lowest value): at most ~2,900 rows in 30 days, instead of ~43,000+. |
| — | Fixed | Stale snapshots are no longer written to history. The old code re-recorded cached numbers on every failed poll, and a single-provider refresh would have re-recorded the others. |

New tests: 5 Rust (redaction, per-group history, hourly minimum, schema upgrade, Claude account email). Total: 11 Rust + 4 TS, all passing.

Still open from the lists above: H1 (launch-at-login, low-quota and pause-when-idle toggles do nothing), M1/M2 (Codex on Windows, needs a real host), M3/D12 (dashboard tab deep-link across windows), M5 (CSP), M8/D10 (hardcoded "Business Team"), M9, D8, D9, D11, L1–L10, and the dev-only `vitest` advisories (L3).

---

# Update — 2026-12-11: toggles, tab links, hardening

| ID | Status | Change |
| :--- | :--- | :--- |
| H1 | Fixed | **Launch at login** registers or removes the OS login item when the setting is saved, and re-syncs at startup. Checked with the real app under Xvfb on Linux: `true` created `~/.config/autostart/TokenPulse.desktop`; `false` removed it. Windows uses the same plugin call but a different OS backend (the Run registry key), so it is not tested here. **Low-quota alert** sends one native notification when a window drops below 15%, and re-arms after it recovers (unit-tested; not seen on a real desktop). **Pause when idle** had no control anywhere in the UI, so it was removed. |
| M3 / D12 | Fixed | `open_dashboard` takes the tab and emits `dashboard:navigate` to the dashboard window, which switches tabs. Typechecked; not clicked in a real app. |
| M5 | Fixed | Strict production CSP and a separate dev CSP (see SECURITY.md §6). The production policy was tested in Chromium on the built app, across every view: no violations, fonts load, inline styles apply. |
| M8 / D10 | Fixed | No hardcoded "Business Team" or "Pro": when a source does not report the plan, the badge falls back to the neutral provider default ("Codex" / "Subscription"). |
| L1 (part) | Fixed | A failed settings save now shows a toast instead of an unhandled rejection. |
| L3 (part) | Fixed | `vitest` 3 → 5.1.2. `pnpm audit` (dev included): 0 vulnerabilities. |
| L7 | Fixed | Event listeners are released if the window unmounts before subscribing finishes. |

Still open: M1/M2 (Codex on Windows, needs a real host), M9 (poll interval takes effect only after the current sleep; manual and scheduled polls can overlap), D8 (rounding), D9 (deck/capsule show Google's minimum pool, unlabeled), D11 (preview switcher wraps at ≤1024 px), L2, L4, L5, L6, L8, L10, the CI actions pinned by tag, and the 5 old clippy warnings.

---

# Update — 2026-12-11: remaining display and polling fixes

| ID | Status | Change |
| :--- | :--- | :--- |
| M9 | Fixed | Changing the poll interval re-times the pending poll at once (the deadline is computed from the last poll). A poll lock stops polls overlapping: scheduled polls skip their turn when one is running; manual, tray and Test refreshes wait. |
| D8 | Fixed | One display rule in TS (`displayPercent`) and Rust (`display_percent`): round **down**, so 99.6% shows 99% (not "100% · Fully charged") and 14.6% shows 14%, matching the "<15%" alert. A sliver above 0 shows 1%. Colours and "full"/"empty" states use the exact value. Unit-tested on both sides. |
| D9 | Fixed | The Dual-Bar Deck caption names the pool behind Google AI's headline number ("low: C&G W"), and deck/capsule tooltips say which pool is shown. |
| D11 | Fixed | Rocker keys grow when a label wraps instead of spilling out, the preview switcher uses short labels, and the preview popover fits short viewports. Checked at 1024×656. |

Still open: M1/M2 (Codex on Windows, needs a real host), L2 (spoofed Claude User-Agent), L4, L5/clippy warnings, L6 (single 740 kB bundle), L8, L10, and CI actions pinned by tag rather than SHA.

---

# Update — 2026-12-13: Desktop HUD on top, right-edge auto-hide

| ID | Status | Change |
| :--- | :--- | :--- |
| H3 | Fixed | The widget's position and dock state belong to the backend: `save_settings` keeps its own `widgetX`/`widgetY`/`widgetDocked` and ignores the stale copies other windows send. Settling a drag now emits `usage:updated`, and Reset Position is a dedicated `reset_widget_position` command. |
| — | New | The Desktop HUD floats above apps (it was pinned to the wallpaper layer). Releasing a drag within 16 px of the right edge docks it flush, unless another monitor continues past that edge. When docked, it slides into the edge 0.7 s after the mouse leaves, leaving a 6 px strip with one health-coloured segment per provider; resting on the strip for 0.2 s slides it back out. Setting: "Auto-hide at right edge" (on by default). |

Tests: the dock rule and the hidden/shown positions are unit-tested in Rust. The page's timing was driven in Chromium against a stand-in for Tauri's bridge (initial tuck at 1.5 s, no reveal on a 120 ms brush, reveal after 0.2 s, hide 0.7 s after leaving, cancelled when the mouse returns): 9/9 pass. **Not run:** the window slide itself and drag-to-dock, which need a Windows desktop.
