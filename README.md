# !TokenPulse

A local-first, zero-telemetry **Windows 11/10 system tray, desktop HUD & dashboard monitor** built with **Tauri v2 (Rust + React 19 + TypeScript + Tailwind CSS v4)** and inspired by tactile hardware design.

Monitor weekly & 5-hour remaining quotas, refresh countdowns, and subscription renewal/expiry dates across your AI subscriptions in one place:

* **Google AI Pro (Antigravity CLI `agy`)** — tracks both **Gemini Models** and **Claude & GPT Models** pools (Weekly + 5-Hour)
* **Claude Pro / Max** — shared pool across Claude Code CLI, Claude Desktop, and `claude.ai`
* **ChatGPT Business Team / Plus / Pro** — OpenAI Codex CLI (`wham/usage` with workspace `ChatGPT-Account-Id` + `codex app-server` fallback)

## Highlights
* **3 Direct-View Desktop Widget Modes:**
  * **Desktop HUD (Wallpaper Layer):** Half-transparent glass panel pinned behind your normal apps right on your wallpaper, with adjustable glass opacity (30%–100%), position lock, and optional click-through ghost mode.
  * **Dual-Bar Telemetry Deck:** Always-on-top `436 × 50px` squircle hardware strip showing both **Weekly** and **5-Hour** bars simultaneously across all 3 subscriptions.
  * **Micro Corner Capsule:** Ultra-slim `34px` corner pill with hover-reveal controls that tucks cleanly above the taskbar clock.
* **DPI-Aware Tray Popover & Full Dashboard:** Automatically re-scales and rescues windows onto your primary display when plugging or unplugging external monitors.
* **4 Collectible Tactile Skins:** `SKNx001 Graphite` (obsidian black & dark grey), `SKNx002 Chroma` (ceramic light), `SKNx003 Tokyo Night`, and `SKNx004 Stone`.
* **Subscription-Only Focus:** Tracks **remaining quota %**, **refresh countdowns**, **12-week Mon–Sun usage cadence calendar**, and **renewal / plan expiry dates** with auto-rollover reminders—zero API billing clutter.
* **Privacy & Read-Only Discovery (Windows + Running WSL2):**
  * Zero analytics, zero external telemetry, and zero credential mutation (never rotates third-party OAuth tokens or scrapes browser cookies).
  * Automatically discovers local CLI tools across native Windows (`%USERPROFILE%`, `%LOCALAPPDATA%`) and *currently running* WSL2 distros (`\\wsl.localhost\<distro>\home\<user>\...`) without cold-booting idle WSL VMs.
  * One-click **Sanitized Diagnostics** export automatically strips account emails and local OS usernames before sharing in bug reports.

---

## Live Quota Sources

| Subscription | Primary Live Source | Fallback / Env Override |
| :--- | :--- | :--- |
| **Google AI Pro (Antigravity)** | Official **Antigravity CLI** (`agy usage --json`) on Windows (`%LOCALAPPDATA%\agy\bin\agy.exe` / `PATH`) & running WSL2 (`~/.local/bin/agy`) | `TOKENPULSE_AGY_BIN` custom executable path |
| **Claude Pro / Max** | Claude Code OAuth (`~/.claude/.credentials.json` on Windows & running WSL2) → `GET api.anthropic.com/api/oauth/usage` | `CLAUDE_CODE_OAUTH_TOKEN`, `TOKENPULSE_CLAUDE_CREDENTIALS`, or `TOKENPULSE_CLAUDE_SESSION_KEY` + `TOKENPULSE_CLAUDE_ORG_ID` |
| **ChatGPT / Codex** | Codex CLI `~/.codex/auth.json` (Windows & running WSL2) → `GET chatgpt.com/backend-api/wham/usage` with `ChatGPT-Account-Id` | Official `codex app-server --listen stdio://` JSON-RPC (`account/rateLimits/read`, keyring-safe) or `TOKENPULSE_CODEX_AUTH` |

---

## Download & Install (Windows 11 / 10)

1. Open the [**GitHub Releases**](../../releases) page and download the latest standalone `.msi` (or `-setup.exe`) installer alongside `checksums.txt`.
2. *(Optional)* Verify the SHA-256 checksum in PowerShell:
   ```powershell
   Get-FileHash .\TokenPulse_*_x64_en-US.msi -Algorithm SHA256
   ```
3. **Note on Windows SmartScreen:** Because community builds are not signed with a paid Windows Authenticode EV certificate, Windows SmartScreen may show *"Unknown publisher"*. Click **More info → Run anyway** (or build from source below).
4. **Upgrading:** Installing a newer version overwrites the app in-place while preserving all local settings, subscriptions, and SQLite history under `%APPDATA%\dev.tokenpulse.desktop\`.

---

## Development & Building from Source

### 1. Preview UI in Browser (Linux, WSL2, macOS, or Windows)
Browser preview runs in **Demo Mode with sample data** so you can inspect all views (Desktop HUD, Dual-Bar Deck, Micro Capsule, Tray Popover, Dashboard, and all 4 skins) without needing local CLI credentials:

```bash
pnpm install
pnpm dev
```

### 2. Run Typecheck, Unit Tests & Production Frontend Build
```bash
pnpm test
pnpm build
```

### 3. Build & Run Native Windows Desktop App (PowerShell)
Install [Rust](https://rustup.rs/), [Node.js 22+](https://nodejs.org/), `pnpm`, and Visual Studio C++ Build Tools on Windows (use a native NTFS path such as `C:\dev\token-monitor` for fast incremental builds):

```powershell
pnpm install
pnpm tauri dev      # Runs with live Windows tray icon + real local quota sync
pnpm tauri build    # Generates NSIS (-setup.exe) & MSI installers in src-tauri/target/release/bundle/
```

Push a `v*` tag on GitHub to trigger `.github/workflows/release-windows.yml` on `windows-latest` and publish standalone `.msi`, `-setup.exe`, and `checksums.txt` release assets automatically.

---

## Architecture & Design Docs
* [Technical Architecture](docs/ARCHITECTURE.md)
* [UI/UX Design Specification](docs/DESIGN_SPEC.md)
* [Floating Pill Redesign Board](docs/floating-pill-redesign-figma.png)

## License
[MIT](LICENSE)
