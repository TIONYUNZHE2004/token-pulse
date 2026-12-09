# !TokenPulse

A local-first, zero-telemetry **Windows 11/10 system tray & desktop dashboard** built with **Tauri v2 (Rust + React 19 + TypeScript + Tailwind CSS v4)** and inspired by tactile hardware design.

Monitor weekly & 5-hour remaining quotas, refresh countdowns, and subscription renewal/expiry dates across your AI subscriptions in one place:

* **Google AI Pro (Antigravity CLI `agy`)** — tracks both **Gemini Models** and **Claude & GPT Models** pools (Weekly + 5-Hour)
* **Claude Pro** — shared pool across Claude Code CLI, Claude Desktop, and `claude.ai`
* **ChatGPT Business Team / Plus / Pro** — OpenAI Codex CLI (`wham/usage` with workspace `ChatGPT-Account-Id`)

## Highlights
* **Direct-View Desktop Widgets:** Choose between a half-transparent **Desktop HUD** (pinned behind apps on your wallpaper), a **Dual-Bar Telemetry Deck** (Option B: always-on-top showing both Weekly & 5-Hour bars simultaneously), or a **Micro Corner Capsule** (Option C: ultra-slim 34px corner pill with hover-reveal controls), plus a DPI-aware tray popover.
* **4 Collectible Tactile Skins:** `SKNx001 Graphite` (obsidian black & dark grey), `SKNx002 Chroma` (ceramic light), `SKNx003 Tokyo Night`, and `SKNx004 Stone`.
* **Physical Hardware Controls:** Extruded keycaps, machined circular quota dials with 3D spatial tilt, warm-amber pill switches, frosted toast capsules, and optional zero-dependency Web Audio tactile clicks.
* **Subscription-Only Focus:** Tracks **remaining quota %**, **refresh countdowns**, **12-week Mon–Sun usage cadence calendar**, and **renewal / plan expiry dates** with auto-rollover reminders—zero API billing clutter.
* **Strictly Read-Only Credential Discovery (Windows + Running WSL2):** Automatically reads standard local CLI credential files across native Windows (`%USERPROFILE%`, `%APPDATA%`) and *currently running* WSL2 distros (`\\wsl.localhost\<distro>\home\<user>\...`) without cold-booting idle WSL VMs or rotating third-party OAuth tokens.

---

## How Live Sync Works vs. Browser Preview

* **Browser Preview (`pnpm dev` → `http://localhost:1420`):** Standard web browsers cannot read local OS credential files or call provider quota APIs cross-origin, so browser preview runs in **Demo Mode with sample percentages** for UI testing.
* **Native Desktop App (`pnpm tauri dev` / Windows Installer):** The Rust backend automatically discovers your local credentials and fetches your **real live remaining %** and reset countdowns.

### Automatic Live Quota Fetching (How TokenPulse Gets Accurate Numbers)
TokenPulse uses the same proven local-first mechanisms as `CodexBar`, `AI-Usage-for-Windows`, and `ItsJazii/pane`:

| Subscription | Primary Live Source | Fallback / Override |
| :--- | :--- | :--- |
| **Google AI Pro (Antigravity)** | Official **Antigravity CLI** (`agy usage --json`) across Windows (`%LOCALAPPDATA%\agy\bin\agy.exe` / `PATH`) & running WSL2 (`~/.local/bin/agy`) — reads both **Gemini Models** and **Claude & GPT Models** pools | `TOKENPULSE_AGY_BIN` custom executable override |
| **Claude Pro** | Claude Code OAuth (`~/.claude/.credentials.json` on Windows & running WSL2) → `GET api.anthropic.com/api/oauth/usage` (shared pool across Claude Desktop, Web & CLI) | `CLAUDE_CODE_OAUTH_TOKEN`, `TOKENPULSE_CLAUDE_CREDENTIALS`, or `TOKENPULSE_CLAUDE_SESSION_KEY` + `TOKENPULSE_CLAUDE_ORG_ID` |
| **ChatGPT / Codex** | Codex CLI `~/.codex/auth.json` (Windows & running WSL2) → `GET chatgpt.com/backend-api/wham/usage` with `ChatGPT-Account-Id` | Official **`codex app-server --listen stdio://`** JSON-RPC (`account/rateLimits/read`, keyring-safe!) or `TOKENPULSE_CODEX_AUTH` |

---

## Quick Start

### 1. Preview UI in Browser (Linux, WSL2, macOS, or Windows)
```bash
pnpm install
pnpm dev
```

### 2. Run Tests & Frontend Production Build
```bash
pnpm test
pnpm build
```

### 3. Build & Run Native Windows Desktop App (PowerShell)
Install [Rust](https://rustup.rs/), [Node.js 22+](https://nodejs.org/), `pnpm`, and Visual Studio C++ Build Tools on Windows (keep the repo on a native NTFS path such as `C:\dev\token-monitor` for fast incremental builds):

```powershell
pnpm install
pnpm tauri dev      # Runs with live Windows tray icon + real local quota sync
pnpm tauri build    # Generates NSIS (-setup.exe) & MSI installers in src-tauri/target/release/bundle/
```

Push a `v*` tag on GitHub to trigger `.github/workflows/release-windows.yml` and automatically build Windows NSIS & MSI releases via `windows-latest`.

## License
MIT
