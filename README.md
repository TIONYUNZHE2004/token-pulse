<div align="center">

<img src="docs/assets/logo.svg" alt="!TokenPulse Logo" width="84" height="84" />

# !TokenPulse

**Tactile Windows 11/10 Desktop HUD, Floating Telemetry Bar & Tray Monitor for your AI Subscriptions.**  
*Remaining weekly & 5-hour quotas, refresh countdowns, and renewal alerts — local-first, zero-telemetry, supply-chain hardened.*

<p>
  <a href="https://github.com/TIONYUNZHE2004/token-pulse/releases">
    <img src="https://img.shields.io/github/v/release/TIONYUNZHE2004/token-pulse?style=for-the-badge&color=FF542E&labelColor=131418" alt="Latest Release" />
  </a>
  <a href="https://github.com/TIONYUNZHE2004/token-pulse/actions/workflows/release-windows.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/TIONYUNZHE2004/token-pulse/release-windows.yml?style=for-the-badge&label=Windows%20CI&labelColor=131418" alt="Windows CI" />
  </a>
  <img src="https://img.shields.io/badge/Windows_11%2F10_%2B_WSL2-0078D4?style=for-the-badge&logo=windows&logoColor=white&labelColor=131418" alt="Windows + WSL2" />
  <img src="https://img.shields.io/badge/Tauri_v2-Rust_%2B_React_19-FFA000?style=for-the-badge&logo=tauri&logoColor=white&labelColor=131418" alt="Tauri v2" />
  <a href="SECURITY.md">
    <img src="https://img.shields.io/badge/Supply_Chain-Locked_%26_Auditable-2ED47A?style=for-the-badge&labelColor=131418" alt="Supply Chain Policy" />
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-7AA2F7?style=for-the-badge&labelColor=131418" alt="MIT License" />
  </a>
</p>

<p>
  <a href="#-supported-ai-subscriptions">Supported AI Plans</a> •
  <a href="#-product-views--widget-modes">Product Views</a> •
  <a href="#-security--supply-chain-protection">Security &amp; Supply Chain</a> •
  <a href="#-download--install">Download</a> •
  <a href="#-build-from-source">Build from Source</a>
</p>

<br />

<img src="docs/assets/preview-dashboard.png" alt="!TokenPulse Dashboard Overview (SKNx001 Graphite)" width="94%" />

</div>

---

> ### 💡 Why I Built This (Honest Disclaimer)
> **Yes, this is an AI-assisted project ("AI slop" crafted & audited for daily use).**  
> I built it because an AI quota monitor has to read your local OAuth tokens and CLI sessions—and I simply **do not trust running random public binaries or auto-updating dependency trees** with those credentials due to repo poisoning and supply-chain attacks.  
> **You shouldn't blindly trust my prebuilt binary either:** the entire Rust core is intentionally small and readable (~1,600 LOC), dependencies are frozen (never blindly auto-bumped), and you can audit every single network call in 5 seconds and build it yourself from source.

---

## ✨ Supported AI Subscriptions (All Plan Tiers)

!TokenPulse works across **Free, Plus, Pro, Ultra, Max, Business Team, and Enterprise** subscriptions automatically—strictly read-only across **Windows Native** and **running WSL2 distros**, with zero API billing clutter.

<table>
  <tr>
    <td align="center" width="33%" valign="top">
      <br />
      <img src="docs/assets/icon-google.svg" alt="Google AI / Antigravity" width="52" height="52" />
      <br /><br />
      <strong>Google AI</strong><br />
      <sub><code>Free · Plus · Pro · Ultra</code></sub>
      <br /><br />
      Tracks <strong>both</strong> Antigravity pools:<br />
      • <strong>Gemini Models</strong> (Weekly + 5-Hour)<br />
      • <strong>Claude &amp; GPT Models</strong> (Weekly + 5-Hour)<br /><br />
      <sub>Source: Official <code>agy usage --json</code> (Win11 &amp; WSL2)</sub>
    </td>
    <td align="center" width="33%" valign="top">
      <br />
      <img src="docs/assets/icon-claude.svg" alt="Claude" width="52" height="52" />
      <br /><br />
      <strong>Claude</strong><br />
      <sub><code>Pro · Max · Team · Enterprise</code></sub>
      <br /><br />
      Shared CLI / Desktop / Web pool:<br />
      • <strong>Weekly Limit</strong> + reset countdown<br />
      • <strong>5-Hour Limit</strong> + auto tier badge<br /><br />
      <sub>Source: <code>~/.claude/.credentials.json</code> (picks freshest)</sub>
    </td>
    <td align="center" width="33%" valign="top">
      <br />
      <img src="docs/assets/icon-openai.svg" alt="ChatGPT / Codex" width="52" height="52" />
      <br /><br />
      <strong>ChatGPT / Codex</strong><br />
      <sub><code>Free · Plus · Pro · Team · Enterprise</code></sub>
      <br /><br />
      Workspace-aware rolling limits:<br />
      • <strong>Weekly Limit</strong> + reset countdown<br />
      • <strong>5-Hour Limit</strong> + auto tier badge<br /><br />
      <sub>Source: <code>~/.codex/auth.json</code> + <code>codex app-server</code></sub>
    </td>
  </tr>
</table>

---

## 🖥️ Product Views & Widget Modes

Stop digging into the Windows `^` overflow tray just to check how much quota you have left. Switch seamlessly between **4 tactile surfaces** from the Dashboard or the System Tray right-click menu:

<table>
  <tr>
    <td width="50%" align="center">
      <strong>Translucent Desktop HUD (Wallpaper Layer)</strong><br />
      <sub>Stays behind normal windows on your wallpaper · adjustable opacity &amp; position lock</sub><br /><br />
      <img src="docs/assets/preview-desktop-hud.png" alt="Desktop HUD in Tokyo Night Skin" width="100%" />
    </td>
    <td width="50%" align="center">
      <strong>DPI-Aware System Tray Popover</strong><br />
      <sub>Machined circular gauges · auto-rescales when plugging/unplugging monitors</sub><br /><br />
      <img src="docs/assets/preview-popover.png" alt="Tray Popover in Chroma Light Skin" width="100%" />
    </td>
  </tr>
</table>

<div align="center">

### Always-on-Top Floating Modes: Dual-Bar Deck & Micro Capsule
<sub>High-contrast matte hardware bars engineered to stay razor-sharp even directly over dark terminals &amp; bright tmux status bars</sub>

<br />

<img src="docs/floating-pill-redesign-figma.png" alt="Dual-Bar Telemetry Deck, Micro Capsule & 4 Collectible Skins" width="94%" />

</div>

---

## 🛡️ Security & Supply-Chain Protection

Supply-chain defense is a first-class design requirement of this repository (see full policy in [**SECURITY.md**](SECURITY.md)):

* **No Blind Dependency Updates:** Dependencies are **intentionally frozen** via `pnpm-lock.yaml` and **never** auto-bumped or auto-merged via bots. Package upgrades happen only manually after diff/maintainer review for verified CVEs or breaking fixes.
* **Strict Frozen Lockfile in CI:** GitHub Actions runs strict `pnpm install --frozen-lockfile` (zero fallback installs) with `permissions: contents: read` on all builds and PRs (`contents: write` is isolated solely to tagged release uploads).
* **npm Postinstall Scripts Blocked:** [`pnpm-workspace.yaml`](pnpm-workspace.yaml) blocks all third-party npm lifecycle scripts by default except the explicitly allowlisted `esbuild` bundler.
* **Strictly Read-Only & Zero Cookie Scraping:** Never modifies `~/.claude/`, `~/.codex/`, or `~/.gemini/`; never rotates CLI OAuth refresh tokens; never scrapes Chromium/Edge DPAPI cookies; installs per-user (`currentUser`, no admin prompt); and auto-redacts emails + local OS usernames in exported Diagnostics.
* **Minimal Auditable Network Surface (Self-Audit in 5 Seconds):**
  ```bash
  grep -rn "https\?://" src-tauri/src/ src/
  ```
  The app talks **only** to `https://api.anthropic.com/api/oauth/usage` (or optional `claude.ai/api/organizations/{org_id}/usage` if you explicitly set a session key) and `https://chatgpt.com/backend-api/wham/usage`, plus local official `agy usage --json` and `codex app-server`. All fonts (`@fontsource/*`) are bundled 100% offline—zero Google Fonts CDN calls, zero analytics, zero telemetry.

<details>
<summary><strong>Full Audited Direct Dependency List (Rust + Frontend)</strong></summary>

**Rust Backend (`src-tauri/Cargo.toml`)**
| Crate | Purpose |
| :--- | :--- |
| `tauri` (`tray-icon`, `image-png`) | Native Windows shell, tray icon & WebView2 IPC |
| `tauri-plugin-single-instance` | Prevent duplicate app instances |
| `tauri-plugin-autostart` | Optional launch at Windows login |
| `tauri-plugin-notification` | Local Windows quota & renewal alerts |
| `tauri-plugin-opener` | Open billing portal links on user click |
| `tauri-plugin-store` | Tauri store integration |
| `reqwest` (`json`, `rustls-tls`) | Pure-Rust TLS client for the 2 quota endpoints |
| `rusqlite` (`bundled`) | Local SQLite database for 30-day history |
| `tokio` | Async runtime for concurrent polling & silent subprocesses |
| `serde`, `serde_json`, `chrono`, `dirs`, `async-trait`, `thiserror` | JSON parsing, date rollover math & typed errors |

**Frontend (`package.json`)**
| Package | Purpose |
| :--- | :--- |
| `react`, `react-dom` | UI rendering |
| `@tauri-apps/api`, `@tauri-apps/plugin-*` | Local IPC bridge to Rust backend |
| `lucide-react` | Vector UI icons |
| `recharts` | 30-day remaining quota area chart |
| `@fontsource/barlow-condensed`, `plus-jakarta-sans`, `jetbrains-mono` | 100% offline bundled typography |
| `tailwindcss`, `vite`, `typescript`, `vitest` *(dev only)* | Local bundler, styling & unit tests |

</details>

---

## 🎛️ More Highlights

* **4 Collectible Tactile Skins:** Swap instantly between **`SKNx001 Graphite`**, **`SKNx002 Chroma`**, **`SKNx003 Tokyo Night`**, and **`SKNx004 Stone`** — with optional zero-dependency Web Audio tactile clicks.
* **Built for Windows 11 + WSL2 Developers:** Discovers Windows native paths (`%USERPROFILE%`, `%LOCALAPPDATA%`) and *only currently running* WSL2 distros (`\\wsl.localhost\<distro>\home\<user>\...`) silently (`CREATE_NO_WINDOW`) without cold-booting stopped VMs.
* **Subscription Renewal & Expiry Tracker:** Local-midnight renewal/expiry countdowns, auto-rollover reminders, 30-day SQLite trend chart, and a 12-week Mon–Sun usage cadence calendar.
* **Multi-Monitor DPI Safe:** Dynamically resizes on monitor unplug/DPI changes and rescues off-screen windows back onto your primary display.

---

## 📦 Download & Install

> **Security Tip:** For maximum assurance, we recommend auditing `src-tauri/src/` and building from source below. If you prefer prebuilt installers:

1. Download the latest standalone **`.msi`** (or **`-setup.exe`**) and `checksums.txt` from [**GitHub Releases**](https://github.com/TIONYUNZHE2004/token-pulse/releases).
2. Run the installer — newer versions upgrade in-place automatically while preserving your local settings, renewals, and history under `%APPDATA%\dev.tokenpulse.desktop\`.

<details>
<summary><strong>Verify SHA-256 Checksum &amp; Windows SmartScreen Note</strong></summary>

```powershell
Get-FileHash .\TokenPulse_*_x64_en-US.msi -Algorithm SHA256
```

Compare against `checksums.txt` from the same release. Because community builds are not signed with a paid Authenticode EV certificate, Windows SmartScreen may show *"Unknown publisher"* — click **More info → Run anyway**, or build from source below.

</details>

<details>
<summary><strong>Environment Variable Overrides (Optional)</strong></summary>

| Variable | Provider | Purpose |
| :--- | :--- | :--- |
| `TOKENPULSE_AGY_BIN` | Google AI | Custom path to the `agy` executable |
| `CLAUDE_CODE_OAUTH_TOKEN` | Claude | Direct OAuth token override |
| `TOKENPULSE_CLAUDE_CREDENTIALS` | Claude | Custom path to `.credentials.json` |
| `TOKENPULSE_CLAUDE_SESSION_KEY` + `TOKENPULSE_CLAUDE_ORG_ID` | Claude | Optional web session fallback |
| `TOKENPULSE_CODEX_AUTH` | ChatGPT / Codex | Custom path to Codex `auth.json` |

</details>

---

## 🛠️ Build from Source

### 1. Interactive Browser Preview (Linux, WSL2, macOS, or Windows)
Inspect every surface (**Desktop HUD**, **Dual-Bar Deck**, **Micro Capsule**, **Tray Popover**, **Dashboard**) and all 4 skins immediately with sample data:

```bash
pnpm install --frozen-lockfile
pnpm dev
```

### 2. Run Typecheck, Tests & Production Frontend Build
```bash
pnpm test
pnpm build
```

### 3. Build & Run Native Windows App (PowerShell)
Requires [Rust](https://rustup.rs/), [Node.js 22+](https://nodejs.org/), `pnpm`, and Visual Studio C++ Build Tools (keep the repo on a native NTFS path like `C:\dev\token-pulse` for fast incremental builds):

```powershell
pnpm install --frozen-lockfile
pnpm tauri dev      # Live Windows tray icon, desktop widgets & real local quota sync
pnpm tauri build    # Outputs .msi & -setup.exe installers in src-tauri/target/release/bundle/
```

---

## 🤝 Contributing & Docs

Contributions, new provider adapters, and security reviews are welcome! Pull requests against `main` run with read-only CI permissions and automatically verify frontend tests, build, and `cargo test`. Please keep dependency additions minimal and justify any new crate or package.

* [Security & Supply-Chain Policy](SECURITY.md)
* [Technical Architecture](docs/ARCHITECTURE.md)
* [UI/UX Design Specification](docs/DESIGN_SPEC.md)
* [License (MIT)](LICENSE)
