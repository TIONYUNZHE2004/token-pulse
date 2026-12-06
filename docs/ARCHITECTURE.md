# TokenPulse — Technical Architecture Specification

> Synthesized from multi-agent research across `steipete/CodexBar`, `haliltalhaertan/ProviderDeck`, `datell1357/AI-Usage-for-Windows`, `chaoxu/quotapulse`, `chaehyun2/claudetuner`, `ItsJazii/pane`, `deviffyy/OpenQuota`, `JoshuaWang2211/ai-quota-deck`, `dontcallmejames/CodexBar-Windows`, and `nek0der/CodexBarWin`.

---

## 1. High-Level System Architecture

**TokenPulse** is a local-first, zero-telemetry **Tauri v2** desktop application (Rust backend + React 19 / TypeScript / Tailwind CSS v4 frontend) built specifically for **Windows 11/10 + WSL2** workflows.

It monitors live rolling quotas and reset countdowns across **Google AI Pro (Gemini / Antigravity)**, **Claude Pro**, and **ChatGPT Business Team**, paired with a local **Subscription Renewal & Expiry Manager**.

```mermaid
flowchart TB
    subgraph Windows["Windows 11 / 10 Host (Tauri v2 Rust Core)"]
        Tray["System Tray Icon + Hover Tooltip + Native Menu"]
        Poller["Async Tokio Poller (3-5m cadence + per-provider backoff)"]
        Store["Local Storage: tauri-plugin-store (settings, subscriptions, cache) + rusqlite (30d history)"]
        Bridge["Optional Loopback Bridge (127.0.0.1) for Web-Only Browser Extension"]

        subgraph Adapters["Provider Adapters (Read-Only Trait)"]
            Claude["ClaudeAdapter"]
            ChatGPT["ChatGptCodexAdapter"]
            Google["GoogleGeminiAdapter"]
        end

        subgraph WindowsUI["Dual WebView2 Windows (Single React + Tailwind Bundle)"]
            Popover["Tray Popover (392x496, Acrylic/Blur, hide-on-blur)"]
            Dashboard["Expanded Dashboard (960x680, Mica/Tabbed, close-to-tray)"]
        end
    end

    subgraph Sources["Credential & Quota Sources (Win + WSL2)"]
        WinFS["Windows %USERPROFILE% / %APPDATA%"]
        WSLFS["Running WSL2 Distros (\\wsl.localhost\\<distro>\\home\\<user>)"]
        LocalRPC["Local RPCs (codex app-server, Antigravity GetUserStatus)"]
        WebExt["Optional Browser Extension (claude.ai, chatgpt.com, gemini.google.com)"]
    end

    Poller --> Adapters
    Adapters --> WinFS
    Adapters --> WSLFS
    Adapters --> LocalRPC
    WebExt -.-> Bridge
    Bridge --> Store
    Poller --> Store
    Poller -- "app.emit('usage:updated')" --> WindowsUI
    Poller -- "set_tooltip / set_icon" --> Tray
    Tray -- "Left-Click / Right-Click" --> WindowsUI
```

---

## 2. Core Design Principles & Security Guardrails

1. **Strictly Read-Only on Third-Party Credentials (`ProviderDeck` pattern):**
   * Never mutate, rotate, or write back OAuth `refresh_token` files owned by Claude Code, Codex CLI, or Gemini CLI (concurrent refresh races invalidate active CLI sessions).
   * Prefer delegating to official local RPCs (`codex app-server`, Antigravity `GetUserStatus`) when available; on HTTP `401`, display a calm *"Session expired — re-authenticate in CLI"* status rather than retrying in a loop.
2. **Never Extract Chromium/Electron DPAPI Cookies:**
   * Scraping browser cookies via Windows DPAPI frequently triggers Windows Defender/EDR false positives and breaks under Chromium App-Bound Encryption.
   * For web-only sessions (e.g., consumer `gemini.google.com`), support an **opt-in loopback bridge (`127.0.0.1`)** fed by a lightweight Manifest V3 companion browser extension later (Phase 2/add-on), with strict `Host`/`Origin` validation and zero external network telemetry.
3. **Never Cold-Boot Stopped WSL2 VMs:**
   * Before scanning `\\wsl.localhost\<distro>\...`, run `wsl.exe -l --running -q` silently (`CREATE_NO_WINDOW = 0x08000000`, `WSL_UTF8=1`) and only inspect **currently running** distros (or a user-pinned distro).
   * Deduplicate identical accounts across Windows and WSL2 by normalized `account_id` / `email` so dual-environment users never double-poll.
4. **Instant Popover Render + Graceful Stale Cache:**
   * Never show a blank spinner on tray click. Immediately render the last cached snapshot from `cache.json` and update asynchronously via Tauri events.

---

## 3. Provider Discovery, Fetch Strategies & Fallbacks

All providers implement a unified Rust trait:

```rust
#[async_trait]
pub trait ProviderAdapter: Send + Sync {
    fn id(&self) -> ProviderId;
    async fn discover_sources(&self, ctx: &DiscoveryContext) -> Vec<DiscoveredSource>;
    async fn fetch_quota(&self, source: &DiscoveredSource) -> Result<ProviderQuotaSnapshot, ProviderError>;
}
```

### 3.1 Claude Pro (`ClaudeAdapter`)
Claude Code CLI, Claude Desktop, and `claude.ai` share a single account-level quota pool.
* **Discovery (Windows + Running WSL2):**
  * Windows: `%USERPROFILE%\.claude\.credentials.json` (and `CLAUDE_CODE_OAUTH_TOKEN` env)
  * WSL2: `\\wsl.localhost\<distro>\home\<user>\.claude\.credentials.json`
* **Primary Fetch (OAuth Usage API):**
  * `GET https://api.anthropic.com/api/oauth/usage`
  * Required headers: `Authorization: Bearer <claudeAiOauth.accessToken>`, `anthropic-beta: oauth-2025-04-20`, `User-Agent: claude-code/1.0.0`
  * Parsed fields: `five_hour.{utilization, resets_at}`, `seven_day.{utilization, resets_at}`, `seven_day_sonnet`, `seven_day_opus`, `extra_usage`.
  * Plan badge read locally from `claudeAiOauth.subscriptionType` (`pro`, `max`) and `rateLimitTier`.
* **Fallbacks:**
  * Local JSONL telemetry parser (`~/.claude/projects/**/*.jsonl`) for local token activity when OAuth is unavailable (explicitly badged as *Local Activity*, not live server quota).
  * Optional browser extension push (`claude.ai/api/organizations/{orgId}/usage`) for web-only users.

### 3.2 ChatGPT Business Team (`ChatGptCodexAdapter`)
* **Discovery (Windows + Running WSL2):**
  * Windows: `%USERPROFILE%\.codex\auth.json` (or `$CODEX_HOME/auth.json`) + `codex` binary check
  * WSL2: `\\wsl.localhost\<distro>\home\<user>\.codex\auth.json` + running WSL `codex` check
* **Primary Fetch (Delegated RPC or Direct `wham/usage`):**
  1. **Direct Read-Only OAuth API (fastest, zero process spawn when `auth.json` is present):**
     * `GET https://chatgpt.com/backend-api/wham/usage`
     * Headers: `Authorization: Bearer <access_token>` and **`ChatGPT-Account-Id: <account_id>`** (mandatory for Business/Team workspaces).
     * **Critical parsing rule:** Classify 5-hour (`18000s`) vs. 7-day (`604800s`) windows strictly by `limit_window_seconds`, never by `primary_window` vs. `secondary_window` key name.
     * Parsed fields: `plan_type` (`team`, `plus`, `pro`, `enterprise`), `rate_limit.{primary_window, secondary_window}`, `additional_rate_limits`, `code_review_rate_limit`, `credits`.
  2. **Official CLI RPC (`codex app-server --listen stdio://` → `account/rateLimits/read`):**
     * Used automatically when Codex stores credentials in Windows Credential Manager (`keyring`) or Linux Secret Service where no plaintext `auth.json` exists.
* **Fallbacks:**
  * Passive session JSONL parser (`$CODEX_HOME/sessions/YYYY/MM/DD/rollout-*.jsonl`) with cumulative `TokenCount` deduplication.
  * Optional browser extension push for web-only ChatGPT chat limits.

### 3.3 Google AI Pro (`GoogleGeminiAdapter`)
Because Google splits developer tooling (Gemini CLI / Cloud Code Assist / Antigravity) from consumer `gemini.google.com` AI Pro, the adapter transparently surfaces the active source(s) without fabricating unified numbers:
* **Source 1 — Google Antigravity Local Loopback RPC (Highest fidelity when running):**
  * Discovers running `language_server.exe` / `agy.exe` (or Linux/WSL process) port + local `csrf_token`.
  * `POST https://127.0.0.1:<port>/exa.language_server_pb.LanguageServerService/GetUserStatus` (and `GetCommandModelConfigs`) for live 5-hour & weekly model-pool fractions + reset times.
  * Reads `%APPDATA%\Antigravity\User\globalStorage\state.vscdb` (or `%APPDATA%\Antigravity IDE\...`) as fallback metadata when idle.
* **Source 2 — Gemini CLI / Cloud Code Assist OAuth:**
  * Discovery: `%USERPROFILE%\.gemini\oauth_creds.json` or `\\wsl.localhost\<distro>\home\<user>\.gemini\oauth_creds.json`.
  * `POST https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist` (tier/project discovery) → `POST https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuota`.
  * Converts `buckets[].remainingFraction` into `usedPercent = (1.0 - remainingFraction) * 100.0` alongside `resetTime` and `modelId` (Pro vs. Flash pools).
* **Source 3 — Consumer `gemini.google.com` Web (Opt-In Browser Bridge):**
  * Receives `GXU_FIVE_HOURLY` / `GXU_WEEKLY` pools pushed by the optional companion extension. If no Google source is connected, displays an honest *"Connect Gemini CLI, Antigravity, or Browser Bridge"* callout.

---

## 4. Tauri v2 Desktop & Windows Tray Architecture

### 4.1 Window Topology (Single React Bundle, Two Windows)
Both windows share one compiled Vite/React bundle (`index.html`), branching via `getCurrentWindow().label` (`"popover"` vs. `"dashboard"`):

| Window Label | Dimensions | Decorations & Effects | Behavior |
| :--- | :--- | :--- | :--- |
| **`popover`** | `392 × 496` (auto-fit up to `560px` max height) | `decorations: false`, `transparent: true`, `shadow: true`, `alwaysOnTop: true`, `skipTaskbar: true`, `Effect::Acrylic` → `Effect::Blur` fallback | Hidden on launch; left-click tray toggles anchored above taskbar; auto-hides on `Focused(false)` with **250ms timestamp guard** so clicking tray while open doesn't hide-then-reopen; optional Pin toggle. |
| **`dashboard`** | `960 × 680` (`min 820 × 580`), resizable | `decorations: false` (custom Mica titlebar with `data-tauri-drag-region`) or native dark titlebar, `Effect::Mica` / `Effect::Tabbed` → `Effect::Acrylic` fallback | Created lazily or hidden on launch; `CloseRequested` calls `api.prevent_close(); window.hide();` so closing returns cleanly to tray. |

### 4.2 Tray Icon & Positioning Mechanics
* `TrayIconBuilder::with_id("main-tray")` with `.show_menu_on_left_click(false)`.
* Left-click filters strictly for `MouseButtonState::Up` to avoid double-triggering.
* Positioning uses `TrayIconEvent::Click { rect, .. }` + `monitor.work_area()` in physical pixels (accounting for per-monitor DPI scaling and taskbar edge) with a `12px` inset margin, falling back cleanly if the icon is inside the Windows 11 `^` overflow tray.
* Background poller updates tray hover tooltip automatically via `app.tray_by_id("main-tray")` (e.g., `Gemini 28% · Claude 84% · ChatGPT 12%`).

### 4.3 Official Tauri v2 Plugins & Crates
* `tauri = { version = "2", features = ["tray-icon"] }`
* `tauri-plugin-single-instance = "2"` *(registered FIRST in `tauri::Builder`)*
* `tauri-plugin-store = "2"` (`settings.json`, `subscriptions.json`, `cache.json` in `app_data_dir()`)
* `tauri-plugin-autostart = "2"` (Windows Registry Run key)
* `tauri-plugin-notification = "2"` (Quota >= 85%, fast-burn, and subscription renewal/expiry toasts)
* `tauri-plugin-opener = "2"` (Open provider billing portals safely)
* `rusqlite = { version = "0.32", features = ["bundled"] }` (Rust-owned SQLite for 30-day usage history & trends)
* `reqwest = { version = "0.12", features = ["json", "rustls-tls"] }` (zero OpenSSL Windows bundling headaches)
* `tokio`, `serde`, `serde_json`, `chrono`, `thiserror`
* **Capabilities (`src-tauri/capabilities/default.json`):** Explicitly grants permissions to `"windows": ["popover", "dashboard"]`.

### 4.4 Background Poller, Backoff & Idle Awareness
* Runs inside `tauri::async_runtime::spawn` via `tokio::select!` listening on both a configurable interval timer (default **3 minutes**) and a `tokio::sync::watch` manual-refresh channel.
* Polls enabled providers **concurrently** (`tokio::task::JoinSet`) with a `12s` per-provider timeout.
* **Per-provider exponential backoff:** On `429` / `5xx`, respects `Retry-After` or backs off `60s → 120s → 300s → 900s` with jitter, keeping the last valid snapshot marked `stale: true`.
* **Subscription Rollover Check:** Runs on app startup and at local midnight to auto-advance `auto_renew` subscriptions and trigger de-duplicated renewal/expiry Windows notifications.

---

## 5. Proposed Project Directory Structure

```text
/home/sophist/projects/token-monitor/
├── docs/
│   ├── ARCHITECTURE.md
│   └── DESIGN_SPEC.md
├── .github/
│   └── workflows/
│       └── release-windows.yml      # GitHub Actions (windows-latest + tauri-apps/tauri-action@v1)
├── package.json                     # Vite + React 19 + TS + Tailwind v4 + Lucide + Recharts
├── src/                             # React Frontend (Popover + Dashboard)
│   ├── main.tsx                     # Routes by Tauri window label or URL hash (browser preview mode!)
│   ├── styles/tokens.css            # Windows 11 Dark/Mica design tokens
│   ├── types/                       # QuotaSnapshot, SubscriptionRecord, DiagnosticStatus
│   ├── lib/
│   │   ├── tauri.ts                 # Typed invoke/listen wrappers + automatic browser mock mode
│   │   ├── pacing.ts                # Burn-rate delta & projected exhaustion calculator
│   │   └── subscriptions.ts         # Local-midnight countdown & auto-rollover logic
│   ├── components/
│   │   ├── ProviderCard.tsx         # Unified card with 6px/8px pace-tick progress bars
│   │   ├── QuotaBar.tsx             # Reusable progress bar + vertical pace tick + tooltip
│   │   ├── RenewalBadge.tsx         # Renewal/Expiry countdown pill
│   │   └── SubscriptionDrawer.tsx   # Add/Edit renewal date, cycle, rollover, alerts
│   └── views/
│       ├── PopoverView.tsx          # 392px tray flyout
│       └── DashboardView.tsx        # 960x680 tabbed dashboard (Overview, Subscriptions, History, Connections)
└── src-tauri/
    ├── Cargo.toml
    ├── tauri.conf.json              # Dual-window config + NSIS/MSI bundle targets
    ├── capabilities/default.json    # Explicitly lists ["popover", "dashboard"]
    └── src/
        ├── main.rs / lib.rs         # Tauri setup, tray builder, popover guard, IPC commands
        ├── models.rs                # Shared Serde schemas (quotas, subscriptions, diagnostics)
        ├── wsl.rs                   # Silent wsl.exe (CREATE_NO_WINDOW + WSL_UTF8=1) + UNC reader
        ├── poller.rs                # Concurrent tokio poller + adaptive backoff + tray tooltip updater
        ├── storage.rs               # Store & SQLite 30-day history persistence
        └── providers/
            ├── mod.rs               # ProviderAdapter trait + deduplication
            ├── claude.rs            # Claude OAuth + JSONL fallback
            ├── chatgpt.rs           # Codex wham/usage + app-server RPC + JSONL fallback
            └── google.rs            # Antigravity loopback RPC + Gemini CLI Cloud Code Assist
```

---

## 6. Development, Preview & Windows Packaging Workflow

1. **Instant UI Preview & Logic Testing (Right Here in Linux/WSL):**
   * `pnpm dev` runs the React frontend with a built-in **preview switcher** (`Popover Mode` vs. `Dashboard Mode` + realistic live mock data) so you can inspect and refine every pixel of the UI in your browser immediately.
   * `cargo test` validates all JSON response parsers (`claude`, `wham/usage`, `retrieveUserQuota`, `GetUserStatus`), window-classification logic, pace calculations, and subscription auto-rollover edge cases.
2. **Native Windows `.exe` / `.msi` Packaging:**
   * **Option A (Native Windows PowerShell):** Clone/sync to a native NTFS folder (e.g., `C:\dev\token-monitor`) and run `pnpm tauri dev` (live WebView2 + tray + Mica) or `pnpm tauri build`.
   * **Option B (GitHub Actions CI):** Push a tag to trigger `.github/workflows/release-windows.yml` on `windows-latest` using `tauri-apps/tauri-action@v1` to automatically build signed/unsigned NSIS (`-setup.exe`) and `.msi` installers.
   * **Option C (WSL2 Cross-Compile):** Optional `cargo-xwin` + `nsis` target for building NSIS installers directly from WSL2.
