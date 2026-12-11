# Security & Supply-Chain Policy

## Why This Exists (Honest Context)

**!TokenPulse** is an AI-assisted ("AI slop, audited by hand") local desktop monitor built for one practical reason: **an AI quota monitor reads your local OAuth tokens / CLI sessions**, and blindly trusting third-party public binaries or bloated npm dependency trees with those credentials is a real supply-chain risk.

Because of that, **you should not blindly trust prebuilt binaries from this repo either.** The entire Rust backend is intentionally small (~1,600 lines across 9 files) so you can inspect every outbound request and build it from source yourself in minutes.

---

## Supply-Chain Defense Posture

### 1. Conservative Dependency Freeze (No Blind Updates)
* **We do NOT blindly chase latest dependency versions or auto-merge automated version bumps.**
* Dependencies stay pinned via `pnpm-lock.yaml` and `src-tauri/Cargo.lock` and are updated only intentionally—for verified security fixes or required compatibility—after reviewing upstream changes and maintainer integrity.
* CI enforces strict **`pnpm install --frozen-lockfile`** and **`cargo test --locked`** with zero fallback to loose installs.

### 2. npm Postinstall / Lifecycle Script Blocking
* [`pnpm-workspace.yaml`](pnpm-workspace.yaml) enforces pnpm v11's build-script blocklist: **all** third-party npm `postinstall` / `install` scripts are blocked by default except the explicitly allowlisted `esbuild` bundler binary.

### 3. Least-Privilege CI Pipeline
* [`.github/workflows/release-windows.yml`](.github/workflows/release-windows.yml) defaults to `permissions: contents: read` for all pull requests and branch builds.
* `contents: write` is isolated strictly to the separate `publish-release` job triggered only on `v*` tags, and every release publishes SHA-256 `checksums.txt`.

### 4. Minimal, Auditable Network Surface (2 Default Endpoints + 1 Optional)
The entire application communicates with **only two hardcoded default HTTPS endpoints** (plus one optional web fallback if you explicitly set `TOKENPULSE_CLAUDE_SESSION_KEY`) and official local CLI binaries you already have installed:

| Target | Purpose | File |
| :--- | :--- | :--- |
| `https://api.anthropic.com/api/oauth/usage` | Fetch Claude rolling quota (`Bearer` read-only) | `src-tauri/src/providers/claude.rs` |
| `https://claude.ai/api/organizations/{org_id}/usage` | *(Optional)* Claude web fallback only when `TOKENPULSE_CLAUDE_SESSION_KEY` is set | `src-tauri/src/providers/claude.rs` |
| `https://chatgpt.com/backend-api/wham/usage` | Fetch ChatGPT / Codex rolling quota (`Bearer` + `ChatGPT-Account-Id`) | `src-tauri/src/providers/chatgpt.rs` |
| Local `agy usage --json` | Official Antigravity CLI quota readout (Windows & running WSL2) | `src-tauri/src/providers/google.rs` |
| Local `codex app-server --listen stdio://` | Official Codex CLI keyring-safe fallback | `src-tauri/src/providers/chatgpt.rs` |

Verify the entire network surface yourself in 5 seconds:
```bash
grep -rn "https\?://" src-tauri/src/ src/
```

*(There are no other outbound URLs in the codebase.)*

### 5. Strictly Read-Only Credential & Privacy Rules
* **Never mutates third-party credentials:** Never writes to `~/.claude/`, `~/.claude.json`, `~/.codex/`, or `~/.gemini/`, and never rotates OAuth refresh tokens owned by your CLIs. `~/.claude.json` is read only for `oauthAccount.emailAddress`, to label which Claude account a source belongs to.
* **Zero DPAPI / browser cookie scraping:** Never reads Chromium/Edge encrypted cookie stores.
* **Zero telemetry & zero CDN loads:** All fonts (`@fontsource/*`) and UI assets are bundled offline inside the app; zero analytics, crash reporters, or remote scripts exist.
* **No admin privileges:** Installs per-user (`currentUser`).
* **Sanitized diagnostics export:** One-click diagnostics automatically redacts account emails, hints, and local Windows/WSL2/Linux OS usernames.

---

### 6. WebView Content Security Policy
* `src-tauri/tauri.conf.json` sets a strict CSP: scripts only from the app bundle (`script-src 'self'`, plus Tauri's own build-time hashes and nonces), no remote connections (`connect-src` is limited to Tauri IPC), images and fonts only from the bundle or `data:`, and no plugins, `<base>` or form posts.
* `style-src` allows `'unsafe-inline'` because React renders inline `style` attributes. For the same reason, Tauri's nonce injection is turned off for `style-src` only (`dangerousDisableAssetCspModification: ["style-src"]`). A nonce would make browsers ignore `'unsafe-inline'`.

## Complete Direct Dependency Inventory

### Rust Backend (`src-tauri/Cargo.toml`)
| Crate | Purpose |
| :--- | :--- |
| `tauri` (`tray-icon`, `image-png`) | Native Windows desktop shell, tray icon, and WebView2 IPC |
| `tauri-plugin-single-instance` | Prevent duplicate app instances |
| `tauri-plugin-autostart` | Optional launch at Windows login |
| `tauri-plugin-notification` | Local Windows quota notifications |
| `tauri-plugin-store` | Tauri store integration |
| `reqwest` (`json`, `rustls-tls`) | Pure-Rust TLS HTTPS client for the 2 quota endpoints |
| `rusqlite` (`bundled`) | Local SQLite storage for 30-day quota history |
| `tokio` | Async runtime for concurrent polling & silent subprocess execution |
| `serde` / `serde_json` | JSON serialization & IPC payloads |
| `chrono` | ISO-8601 reset countdowns |
| `dirs` | Standard OS home/config path lookup |
| `async-trait` / `thiserror` | Provider trait & typed error handling |

### Frontend (`package.json`)
| Package | Purpose |
| :--- | :--- |
| `react` / `react-dom` | UI rendering |
| `@tauri-apps/api` + `@tauri-apps/plugin-*` | Typed bridge to local Rust backend |
| `lucide-react` | Vector UI icons |
| `recharts` | 30-day remaining quota area chart |
| `@fontsource/barlow-condensed`, `plus-jakarta-sans`, `jetbrains-mono` | 100% offline bundled fonts (zero Google Fonts network requests) |
| `tailwindcss`, `vite`, `typescript`, `vitest` *(dev)* | Local build & unit test tooling |

---

## Reporting a Vulnerability

If you discover a security or privacy issue, please open a [GitHub Security Advisory](https://github.com/TIONYUNZHE2004/token-pulse/security/advisories) or contact the maintainers privately rather than posting credentials or exploit details in a public issue.
