# !TokenPulse — UI/UX & Design Specification

## 1. Visual Philosophy — Tactile Hardware Craft

**!TokenPulse** is designed around physical hardware affordances inspired by tactile industrial electronics—extruded keycaps, recessed telemetry wells, machined circular quota dials, warm-amber switches, and collectible material finishes—while staying strictly **subscription-only** (remaining quota %, reset countdowns, and usage cadence; zero API billing clutter).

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
1. **Desktop HUD (`364 × 444`, floats above apps):** Half-transparent glass card that stays on top (`alwaysOnTop`). Dragged against the right screen edge it docks and auto-hides: 0.7 s after the mouse leaves it slides into the edge, leaving a 6px strip with one health-coloured segment per provider; resting the mouse on the strip for 0.2 s slides it back out (toggle: *Auto-hide at right edge*). It shows all 3 subscriptions (with inline `Gemini | Claude & GPT` switcher on Google AI Pro), adjustable glass opacity (`30%–100%`), position lock (disables dragging while keeping all buttons clickable), and optional click-through ghost mode.
2. **Dual-Bar Telemetry Deck (`436 × 50`, Always-on-Top):** High-contrast matte squircle hardware bar showing anodized brand micro-icons, primary `%`, and stacked dual **Weekly** + **5-Hour** micro-bars + `W xx · 5h xx` readouts simultaneously.
3. **Micro Corner Capsule (`34px` tall, Always-on-Top):** Right-anchored ultra-minimal pill (`43% | 50% | 54%` with brand dots) that tucks cleanly above the taskbar clock and smoothly slides out Deck + Sync actions only on hover.

### 2.2 System Tray Popover (`src/views/PopoverView.tsx`)
* `400 × 620` logical (fluid `w-full h-full`, automatically clamped and rescaled to active monitor DPI on every open and `ScaleFactorChanged`).
* Top hardware keycap cluster (Sound toggle, Skin swap, Pin, Open Dashboard, Sync), 3 subscription cartridges with machined circular dials, and an LCD-style telemetry footer (soonest refresh + last sync age).

### 2.3 Expanded Dashboard (`src/views/DashboardView.tsx`)
Container-query responsive (`@container`) layout across 3 tabs:
1. **Overview:** Tightest Quota and Next Refresh KPI stages + full expanded provider modules showing all sub-pools side by side, each with a status chip (Stale / Sign in / Rate limited / Error) and last-sync age.
2. **History:** 30-day SQLite remaining-quota area chart (5-Hour / Weekly toggle, lowest value per bucket across all quota pools) + 5-week Mon–Sun usage cadence calendar with date hover readout.
3. **Skins & Sources:** 3D isometric skin selector, Desktop Widget & Floating HUD controls (Mode, Glass Opacity, Position Lock, Click-Through Ghost Mode, Reset Position), polling cadence, tactile audio toggle, auto-discovered Windows/WSL2 sources, and privacy-sanitized diagnostics export.
