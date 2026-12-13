# TokenPulse — Technical Architecture Specification

**TokenPulse** is a local-first, zero-telemetry **Tauri v2** desktop application (Rust backend + React 19 / TypeScript / Tailwind CSS v4 frontend) built for **Windows 11/10 + WSL2** workflows.

It monitors live rolling quotas and reset countdowns across **Google AI Pro (Antigravity CLI `agy`)**, **Claude Pro / Max**, and **ChatGPT Business Team / Plus / Pro**.

---

## 1. High-Level System Architecture

```mermaid
flowchart TB
    subgraph Windows["Windows 11 / 10 Host (Tauri v2 Rust Core)"]
        Tray["System Tray Icon + Hover Tooltip + Context Menu"]
        Poller["Async Tokio Poller (1-10m cadence + per-provider backoff)"]
        Store["Local Storage: JSON settings/cache + rusqlite (30d history)"]

        subgraph Adapters["Provider Adapters (Read-Only Trait)"]
            Google["GoogleGeminiAdapter (agy CLI)"]
            Claude["ClaudeAdapter (OAuth / Env)"]
            ChatGPT["ChatGptCodexAdapter (wham/usage + app-server)"]
        end

        subgraph WindowsUI["Three WebView2 Windows (Single React + Tailwind Bundle)"]
            Popover["Tray Popover (400x620 DPI-aware, hide-on-blur)"]
            Widget["Desktop Widget (HUD / Dual-Bar Deck / Micro Capsule)"]
            Dashboard["Expanded Dashboard (980x680, Mica, close-to-tray)"]
        end
    end

    subgraph Sources["Local Quota Sources (Windows + Running WSL2)"]
        WinFS["Windows %USERPROFILE% / %LOCALAPPDATA%"]
        WSLFS["Running WSL2 Distros (\\wsl.localhost\\<distro>\\home\\<user>)"]
        LocalCLI["Official CLIs (agy usage --json, codex app-server)"]
    end

    Poller --> Adapters
    Adapters --> WinFS
    Adapters --> WSLFS
    Adapters --> LocalCLI
    Poller --> Store
    Poller -- "app.emit('usage:updated')" --> WindowsUI
    Poller -- "set_tooltip" --> Tray
    Tray -- "Left-Click / Right-Click" --> WindowsUI
```

---

## 2. Core Design Principles & Security Guardrails

1. **Strictly Read-Only on Third-Party Credentials:**
   * Never mutate, rotate, or write back OAuth `refresh_token` files owned by Claude Code or Codex CLI (concurrent refresh races can invalidate active CLI sessions).
   * Delegate to official CLIs (`agy usage --json`, `codex app-server`) where supported; on HTTP `401` / auth failure, surface a clear re-authentication hint instead of retrying in a tight loop.
2. **No Browser Cookie / DPAPI Scraping:**
   * Never reads Chromium/Electron DPAPI cookie databases or injects into browser processes.
3. **Never Cold-Boot Stopped WSL2 VMs:**
   * Queries `wsl.exe --list --running --quiet` silently (`CREATE_NO_WINDOW = 0x08000000`, `WSL_UTF8=1`) and inspects only **currently running** distros.
   * Executes WSL2 CLI commands directly via `wsl.exe -d <distro> -u <user> --exec ...` with zero console window flash.
4. **Instant Render + Graceful Stale Cache:**
   * Loads last cached snapshots from `cache.json` immediately on startup and updates asynchronously via Tauri `usage:updated` events.
5. **Sanitized Diagnostics:**
   * `get_sanitized_diagnostics` redacts account emails, hints, and local Windows/WSL2/Linux OS usernames before export.

---

## 3. Provider Discovery & Fetch Strategies

All providers implement a unified Rust trait (`ProviderAdapter` in `src-tauri/src/providers/mod.rs`), and the poller automatically falls through all discovered sources (trying any user-pinned source first) while preserving `discovered_sources` on error.

### 3.1 Google AI Pro (`GoogleGeminiAdapter` — `src-tauri/src/providers/google.rs`)
* **Discovery:**
  * Optional override: `TOKENPULSE_AGY_BIN`
  * Native Windows / Host: `%LOCALAPPDATA%\agy\bin\agy.exe`, `%LOCALAPPDATA%\Programs\antigravity\bin\agy.exe`, `%USERPROFILE%\.local\bin\agy.exe`, or `PATH`
  * Running WSL2 distros: `/home/<user>/.local/bin/agy`, `/usr/local/bin/agy`, `/usr/bin/agy`
* **Fetch:** Executes `agy usage --json` silently (`22s` timeout) and parses both **Gemini Models** (Weekly + 5-Hour) and **Claude & GPT Models** (Weekly + 5-Hour), ignoring Unix-epoch sentinel timestamps (`1970-01-01T00:00:00Z`) for untouched 100% buckets.

### 3.2 Claude Pro / Max (`ClaudeAdapter` — `src-tauri/src/providers/claude.rs`)
* **Discovery:**
  * Windows: `%USERPROFILE%\.claude\.credentials.json` (plus `CLAUDE_CODE_OAUTH_TOKEN`, `TOKENPULSE_CLAUDE_CREDENTIALS`, or optional `TOKENPULSE_CLAUDE_SESSION_KEY` + `TOKENPULSE_CLAUDE_ORG_ID`)
  * Running WSL2: `\\wsl.localhost\<distro>\home\<user>\.claude\.credentials.json`
  * Automatically prioritizes the freshest `.credentials.json` by `expiresAt` descending across Windows and WSL2.
  * Account label: `oauthAccount.emailAddress` from the sibling `~/.claude.json` (read-only).
* **Fetch:** `GET https://api.anthropic.com/api/oauth/usage` with `Authorization: Bearer <accessToken>` and `anthropic-beta: oauth-2025-04-20`.

### 3.3 ChatGPT Business Team / Plus / Pro (`ChatGptCodexAdapter` — `src-tauri/src/providers/chatgpt.rs`)
* **Discovery:**
  * Windows: `%USERPROFILE%\.codex\auth.json` (or `CODEX_HOME/auth.json`, `TOKENPULSE_CODEX_AUTH`) + `codex` binary check
  * Running WSL2: `\\wsl.localhost\<distro>\home\<user>\.codex\auth.json`
* **Fetch:**
  1. Direct read-only OAuth API: `GET https://chatgpt.com/backend-api/wham/usage` with `Authorization: Bearer <access_token>` and `ChatGPT-Account-Id` (classifying 5-hour vs. 7-day windows by `limit_window_seconds`).
  2. Official CLI fallback: `codex app-server --listen stdio://` JSON-RPC (`account/rateLimits/read`) for keyring-backed setups.

---

## 4. Tauri v2 Multi-Window & DPI Architecture

All three windows share one compiled Vite/React bundle (`index.html`), branching by Tauri window label (`"popover"`, `"dashboard"`, `"widget"`):

| Window Label | Dimensions (Logical) | Window Behavior |
| :--- | :--- | :--- |
| **`popover`** | `400 × 620` (clamped to monitor work area) | Frameless, transparent, `alwaysOnTop`, `skipTaskbar`; dynamically resized to active monitor `scale_factor()` on open and `ScaleFactorChanged`; hide-on-blur with 250ms tray click guard + Pin toggle. |
| **`widget`** | **Desktop HUD:** `364 × 444`<br>**Dual-Bar Deck:** `436 × 50`<br>**Micro Capsule:** `290 × 38` | Frameless, transparent, `shadow: false`, `skipTaskbar`; every mode floats on top (`alwaysOnTop`); the Desktop HUD docks to the right screen edge when dragged there and slides away when the mouse leaves (`widget_edge_peek`), leaving a 6px health strip; debounced drag position persistence + automatic primary-monitor rescue on unplug; separate Position Lock vs. Click-Through Ghost Mode. |
| **`dashboard`** | `980 × 680` (`min 820 × 580`) | Frameless custom titlebar with Windows Mica backdrop; close-to-tray (`CloseRequested` hides instead of quitting); automatic monitor rescue on unplug. |

---

## 5. Project Directory Structure

```text
token-monitor/
├── LICENSE
├── README.md
├── docs/
│   ├── ARCHITECTURE.md
│   ├── DESIGN_SPEC.md
│   └── floating-pill-redesign-figma.png
├── .github/workflows/
│   └── release-windows.yml          # Windows CI & tagged GitHub Releases (.msi, -setup.exe, checksums.txt)
├── package.json
├── src/                             # React 19 + TypeScript + Tailwind CSS v4 frontend
│   ├── App.tsx                      # Native multi-window router + Browser Preview Studio
│   ├── styles/tokens.css            # 4 tactile skins + translucent widget glass tokens
│   ├── types/models.ts              # Shared TypeScript data models
│   ├── lib/                         # Tauri IPC, mock preview data, pacing, Web Audio clicks
│   ├── components/                  # NotBoringPrimitives, ProviderIcon, QuotaDial, StatusChip, Calendar
│   └── views/
│       ├── PopoverView.tsx          # Tray flyout
│       ├── WidgetView.tsx           # Desktop HUD, Dual-Bar Deck, and Micro Capsule
│       └── DashboardView.tsx        # Overview, History, Skins & Sources
└── src-tauri/
    ├── Cargo.toml
    ├── tauri.conf.json
    ├── capabilities/default.json
    └── src/
        ├── main.rs / lib.rs         # Tauri setup, DPI clamping, widget manager, tray menu, IPC commands
        ├── models.rs                # Shared Serde schemas
        ├── wsl.rs                   # Silent wsl.exe (CREATE_NO_WINDOW + WSL_UTF8=1) & local command helpers
        ├── poller.rs                # Concurrent JoinSet poller + multi-source fallback + exponential backoff
        ├── storage.rs               # Atomic JSON persistence + SQLite 30-day history + auto-rollover
        └── providers/
            ├── mod.rs               # ProviderAdapter trait
            ├── google.rs            # Antigravity CLI (`agy usage --json`)
            ├── claude.rs            # Claude Code OAuth + env/session fallbacks
            └── chatgpt.rs           # Codex wham/usage + app-server JSON-RPC fallback
```
