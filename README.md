<div align="center">

<img src="docs/assets/logo.svg" alt="!TokenPulse Logo" width="84" height="84" />

# !TokenPulse

**Tactile Windows 11/10 Desktop HUD, Floating Telemetry Bar & Tray Monitor for your AI Subscriptions.**  
*Remaining weekly & 5-hour quotas, refresh countdowns, and renewal alerts — local-first, zero-telemetry, subscription-only.*

<p>
  <a href="https://github.com/TIONYUNZHE2004/token-pulse/releases">
    <img src="https://img.shields.io/github/v/release/TIONYUNZHE2004/token-pulse?style=for-the-badge&color=FF542E&labelColor=131418" alt="Latest Release" />
  </a>
  <a href="https://github.com/TIONYUNZHE2004/token-pulse/actions/workflows/release-windows.yml">
    <img src="https://img.shields.io/github/actions/workflow/status/TIONYUNZHE2004/token-pulse/release-windows.yml?style=for-the-badge&label=Windows%20CI&labelColor=131418" alt="Windows CI" />
  </a>
  <img src="https://img.shields.io/badge/Windows_11%2F10_%2B_WSL2-0078D4?style=for-the-badge&logo=windows&logoColor=white&labelColor=131418" alt="Windows + WSL2" />
  <img src="https://img.shields.io/badge/Tauri_v2-Rust_%2B_React_19-FFA000?style=for-the-badge&logo=tauri&logoColor=white&labelColor=131418" alt="Tauri v2" />
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/License-MIT-2ED47A?style=for-the-badge&labelColor=131418" alt="MIT License" />
  </a>
</p>

<p>
  <a href="#-supported-ai-subscriptions">Supported AI Plans</a> •
  <a href="#-product-views--widget-modes">Product Views</a> •
  <a href="#-download--install">Download</a> •
  <a href="#-build-from-source">Build from Source</a> •
  <a href="#-contributing">Contributing</a>
</p>

<br />

<img src="docs/assets/preview-dashboard.png" alt="!TokenPulse Dashboard Overview (SKNx001 Graphite)" width="94%" />

</div>

---

## ✨ Supported AI Subscriptions

!TokenPulse discovers your existing CLI sessions automatically across **Windows Native** and **running WSL2 distros** — strictly read-only, with zero API billing clutter and zero browser cookie scraping.

<table>
  <tr>
    <td align="center" width="33%" valign="top">
      <br />
      <img src="docs/assets/icon-google.svg" alt="Google AI Pro / Antigravity" width="52" height="52" />
      <br /><br />
      <strong>Google AI Pro</strong><br />
      <sub><code>Antigravity CLI (agy)</code></sub>
      <br /><br />
      Tracks <strong>both</strong> pools simultaneously:<br />
      • <strong>Gemini Models</strong> (Weekly + 5-Hour)<br />
      • <strong>Claude &amp; GPT Models</strong> (Weekly + 5-Hour)<br /><br />
      <sub>Source: Official <code>agy usage --json</code> (Win11 &amp; WSL2)</sub>
    </td>
    <td align="center" width="33%" valign="top">
      <br />
      <img src="docs/assets/icon-claude.svg" alt="Claude Pro / Max" width="52" height="52" />
      <br /><br />
      <strong>Claude Pro / Max</strong><br />
      <sub><code>Claude Code · Desktop · Web</code></sub>
      <br /><br />
      Shared account quota pool:<br />
      • <strong>Weekly Limit</strong> + reset countdown<br />
      • <strong>5-Hour Limit</strong> + pace indicator<br /><br />
      <sub>Source: <code>~/.claude/.credentials.json</code> (auto-picks freshest)</sub>
    </td>
    <td align="center" width="33%" valign="top">
      <br />
      <img src="docs/assets/icon-openai.svg" alt="ChatGPT / Codex" width="52" height="52" />
      <br /><br />
      <strong>ChatGPT / Codex</strong><br />
      <sub><code>Business Team · Plus · Pro</code></sub>
      <br /><br />
      Workspace-aware rolling limits:<br />
      • <strong>Weekly Limit</strong> + reset countdown<br />
      • <strong>5-Hour Limit</strong> + team workspace header<br /><br />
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

## 🎛️ Why !TokenPulse?

* **4 Collectible Tactile Skins:** Swap instantly between **`SKNx001 Graphite`** (obsidian matte black), **`SKNx002 Chroma`** (ceramic light), **`SKNx003 Tokyo Night`**, and **`SKNx004 Stone`** — with optional zero-dependency Web Audio tactile clicks.
* **Built for Windows 11 + WSL2 Developers:** Reads `%USERPROFILE%`, `%LOCALAPPDATA%`, and *only currently running* WSL2 distributions (`\\wsl.localhost\<distro>\home\<user>\...`) via silent `CREATE_NO_WINDOW` execution — never cold-boots stopped WSL VMs.
* **Subscription Renewal & Expiry Tracker:** Track renewal dates, fixed expiry dates, billing cycles, and auto-rollover reminders alongside a **30-day SQLite history chart** and **12-week Mon–Sun usage cadence calendar**.
* **Multi-Monitor DPI Safe:** Automatically recalculates exact physical dimensions on monitor unplug/DPI changes and rescues off-screen windows back to your primary display.
* **Strictly Private & Read-Only:** Zero analytics, zero external telemetry, never mutates CLI refresh tokens, never scrapes Chromium DPAPI cookies, and auto-redacts account emails + OS usernames in one-click Diagnostics export.

---

## 📦 Download & Install

1. Download the latest standalone **`.msi`** (or **`-setup.exe`**) and `checksums.txt` from [**GitHub Releases**](https://github.com/TIONYUNZHE2004/token-pulse/releases).
2. Run the installer — newer versions upgrade in-place automatically while keeping your local settings, renewals, and history intact under `%APPDATA%\dev.tokenpulse.desktop\`.

<details>
<summary><strong>Verify SHA-256 Checksum &amp; Windows SmartScreen Note</strong></summary>

```powershell
Get-FileHash .\TokenPulse_*_x64_en-US.msi -Algorithm SHA256
```

Compare the output against `checksums.txt` from the same release.  
Because community builds are not signed with a paid Authenticode EV certificate, Windows SmartScreen may display *"Unknown publisher"* — click **More info → Run anyway**, or build directly from source below.

</details>

<details>
<summary><strong>Environment Variable Overrides (Optional)</strong></summary>

| Variable | Provider | Purpose |
| :--- | :--- | :--- |
| `TOKENPULSE_AGY_BIN` | Google AI Pro | Custom path to the `agy` executable |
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
pnpm install
pnpm dev
```

### 2. Run Typecheck, Tests & Production Frontend Build
```bash
pnpm test
pnpm build
```

### 3. Run or Package the Native Windows App (PowerShell)
Requires [Rust](https://rustup.rs/), [Node.js 22+](https://nodejs.org/), `pnpm`, and Visual Studio C++ Build Tools (keep the repo on a native NTFS path like `C:\dev\token-pulse` for fast incremental builds):

```powershell
pnpm install
pnpm tauri dev      # Live Windows tray icon, desktop widgets & real local quota sync
pnpm tauri build    # Outputs .msi & -setup.exe installers in src-tauri/target/release/bundle/
```

---

## 🤝 Contributing & Docs

Contributions, new provider adapters, and skin ideas are welcome! Pull requests against `main` automatically run frontend tests, production build, and `cargo test` on `windows-latest`.

* [Technical Architecture](docs/ARCHITECTURE.md)
* [UI/UX Design Specification](docs/DESIGN_SPEC.md)
* [License (MIT)](LICENSE)
