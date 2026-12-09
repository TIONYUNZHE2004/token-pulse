# !TokenPulse — UI/UX & Design Specification

## 1. Visual Philosophy — Tactile Hardware Craft

**!TokenPulse** is designed around physical hardware affordances inspired by tactile industrial electronics—extruded keycaps, recessed telemetry wells, machined circular quota dials, warm-amber switches, and collectible material finishes—while staying strictly **subscription-only** (remaining quota %, reset countdowns, usage cadence, and renewal/expiry dates; zero API billing clutter).

### 4 Collectible Skins (`src/styles/tokens.css`)
| SKU | Name | Palette Character |
| :--- | :--- | :--- |
| **`SKNx001`** | **Graphite** *(Default)* | Reversed obsidian matte black chassis (`#08080A`) with machined dark-grey wells (`#23252D`) and warm-amber accents (`#FFA000`). |
| **`SKNx002`** | **Chroma** | Crisp ceramic white/silver light finish (`#F5F5F7` / `#FFFFFF`) with ink-black primary controls. |
| **`SKNx003`** | **Tokyo Night** | Authentic Tokyo Night indigo (`#1A1B26` / `#24283B`) with periwinkle blue (`#7AA2F7`) and coral (`#F7768E`) accents. |
| **`SKNx004`** | **Stone** | Warm matte limestone (`#D8D3C9` / `#ECE8DF`) with Dieter Rams–inspired signal red (`#FF3B30`). |

### Typography (100% Offline Bundled via `@fontsource`)
* **Display / Hero Digits:** `Barlow Condensed` (ExtraBold, `tabular-nums`)
* **UI Copy:** `Plus Jakarta Sans` (Medium / SemiBold / Bold / ExtraBold)
* **Telemetry & Timers:** `JetBrains Mono` (Medium / Bold / ExtraBold, `tabular-nums`)

### Health & Quota Color Semantics
* **Healthy (`>= 35%` remaining):** Skin healthy emerald (`#2ED47A` on Graphite)
* **Warning (`15% – 34%` remaining):** Warm amber (`#FFB020`)
* **Critical (`< 15%` remaining):** Signal vermilion (`#FF542E`, subtle pulse on floating widgets)

---

## 2. Surfaces & Window Modes

### 2.1 Direct-View Desktop Widget (`src/views/WidgetView.tsx`)
Eliminates repeated clicks into the Windows system tray with three toggleable modes:
1. **Desktop HUD (`364 × 444`, Wallpaper Layer):** Half-transparent glass card pinned behind normal apps (`alwaysOnBottom`), displaying all 3 subscriptions (with inline `Gemini | Claude & GPT` switcher on Google AI Pro), adjustable glass opacity (`30%–100%`), position lock (disables dragging while keeping all buttons clickable), and optional click-through ghost mode.
2. **Dual-Bar Telemetry Deck (`436 × 50`, Always-on-Top):** High-contrast matte squircle hardware bar showing anodized brand micro-icons, primary `%`, and stacked dual **Weekly** + **5-Hour** micro-bars + `W xx · 5h xx` readouts simultaneously.
3. **Micro Corner Capsule (`34px` tall, Always-on-Top):** Right-anchored ultra-minimal pill (`43% | 50% | 54%` with brand dots) that tucks cleanly above the taskbar clock and smoothly slides out Deck + Sync actions only on hover.

### 2.2 System Tray Popover (`src/views/PopoverView.tsx`)
* `400 × 620` logical (fluid `w-full h-full`, automatically clamped and rescaled to active monitor DPI on every open and `ScaleFactorChanged`).
* Top hardware keycap cluster (Sound toggle, Skin swap, Pin, Open Dashboard, Sync), 3 subscription cartridges with machined circular dials, and an LCD-style telemetry footer (soonest refresh + soonest renewal).

### 2.3 Expanded Dashboard (`src/views/DashboardView.tsx`)
Container-query responsive (`@container`) layout across 4 tabs:
1. **Overview:** Tightest Quota, Next Refresh, and Next Renewal KPI stages + full expanded provider modules showing all sub-pools side by side.
2. **Renewals & Expiry:** Active plan ledger with local-midnight countdowns, urgent alert banners, auto-rollover support, one-click `Mark Renewed`, and slide-over Add/Edit drawer.
3. **History:** 30-day SQLite remaining-quota area chart + 12-week Mon–Sun usage cadence calendar with date hover readout.
4. **Skins & Sources:** 3D isometric skin selector, Desktop Widget & Floating HUD controls (Mode, Glass Opacity, Position Lock, Click-Through Ghost Mode, Reset Position), polling cadence, tactile audio toggle, auto-discovered Windows/WSL2 sources, and privacy-sanitized diagnostics export.

---

## 3. Subscription Lifecycle Rules (`src/lib/subscriptions.ts`)
1. **Local Midnight Math:** Days remaining are computed against the user's local calendar date (`YYYY-MM-DD`) to prevent UTC off-by-one errors.
2. **Effective Date Precedence:** When `planExpiryDate` is sooner than or equal to `nextRenewalDate` (or `lifecycleMode === 'fixed_expiry'`), the badge highlights `"Expires in Xd"`.
3. **End-of-Month Clamping:** Monthly/quarterly/annual auto-rollover clamps safely to the last day of shorter months (e.g., Jan 31 → Feb 28).
