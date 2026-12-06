# TokenPulse — UI/UX & Subscription Lifecycle Design Specification

> Synthesized from UI teardowns of `robinebers/openusage`, `ItsJazii/pane`, `steipete/CodexBar` (macOS), `deviffyy/OpenQuota`, `haliltalhaertan/ProviderDeck`, and `SethRobinson/AIUsageMonitor`.

---

## 1. Visual Philosophy — "macOS-Grade Restraint on Windows 11"

Most Windows AI quota utilities feel utilitarian because they rely on thick borders, default blue-slate dark themes, unaligned boxes, and noisy red/green coloring. **TokenPulse** adopts four strict design principles:

1. **Depth via Luminance & Hairlines:** Cards sit 4–6% lighter than the Mica dark canvas with `1px` translucent borders (`rgba(255,255,255,0.07)`) and a subtle top specular highlight (`inset 0 1px 0 rgba(255,255,255,0.05)`).
2. **Neutral Charcoal, Never Muddy Blue-Slate:** Anchored to Windows 11 Dark neutral charcoal (`#19191B` @ `88%` over Acrylic/Mica), with an automatic high-opacity solid fallback (`95%`) on Windows 10 or when transparency is disabled.
3. **High Signal-to-Ink Ratio:** A single `6px` progress bar with a `2px` vertical **elapsed-time pace tick** communicates *current usage + window progress + burn-rate safety* in one glance.
4. **Typographic Precision (`tabular-nums` everywhere):** Every percentage, countdown, and currency figure uses `font-variant-numeric: tabular-nums` so ticking timers never jitter horizontally.

---

## 2. Design System Tokens (Tailwind CSS v4)

### 2.1 Surfaces & Borders
| Token | Role | Value |
| :--- | :--- | :--- |
| `--color-mica-base` | Popover & Dashboard canvas | `rgba(25, 25, 27, 0.88)` (`0.96` solid fallback) |
| `--color-surface-chrome` | Sidebar & Popover header/footer | `rgba(255, 255, 255, 0.025)` |
| `--color-surface-card` | Provider cards & KPI tiles | `rgba(255, 255, 255, 0.045)` (hover `0.065`) |
| `--color-surface-track` | Meter tracks, pill fills, inputs | `rgba(255, 255, 255, 0.08)` |
| `--color-stroke-window` | Outer window border | `rgba(255, 255, 255, 0.10)` |
| `--color-stroke-card` | Card hairline border | `rgba(255, 255, 255, 0.07)` |
| `--color-stroke-divider` | Section dividers | `rgba(255, 255, 255, 0.06)` |

### 2.2 Typography & Radius Grammar
* **Primary Font:** `"Segoe UI Variable Text", "Inter", system-ui, sans-serif`
* **Monospace (Diagnostics paths only):** `"Cascadia Code", "JetBrains Mono", ui-monospace, monospace`
* **Nested Corner Radii:**
  * Popover shell: `rounded-[14px]` (`p-3`)
  * Provider cards: `rounded-[10px]` (`p-3`)
  * Badges & icon buttons: `rounded-[6px]`
  * Progress tracks/fills: `rounded-full` (`h-[6px]` popover / `h-[8px]` dashboard)

### 2.3 Restrained Provider Brand Accents
Provider colors appear **only** inside the `24×24px` icon well and subtle chart strokes—never as full-card colored backgrounds.

| Provider | Display Name | Default Plan Badge | Accent Hex | Icon Well |
| :--- | :--- | :--- | :--- | :--- |
| **Google AI Pro** | `Gemini` | `AI Pro` | `#60A5FA` | `bg-[#60A5FA]/12 text-[#93C5FD] ring-1 ring-[#60A5FA]/20` |
| **Claude Pro** | `Claude` | `Pro` | `#D97757` | `bg-[#D97757]/14 text-[#E89B82] ring-1 ring-[#D97757]/25` |
| **ChatGPT Business Team** | `ChatGPT` | `Business Team` | `#10A37F` | `bg-[#10A37F]/13 text-[#5EEAD4] ring-1 ring-[#10A37F]/25` |

### 2.4 Burn-Rate Pacing & Traffic-Light Semantics
For any rolling quota window (e.g., 5h session or 7d weekly pool):
* Let $U$ = `% used`, $E$ = `% of window elapsed` (`(windowSeconds - secondsUntilReset) / windowSeconds * 100`).
* **Pace Delta:** $\Delta = U - E$.
  * **Healthy (`#34D399`):** $U < 70\%$ and $\Delta \le +10\%$.
  * **Nearing Limit / Fast Burn (`#FBBF24`):** $70\% \le U < 90\%$ OR $\Delta > +10\%$ (shows compact `+18% pace` amber chip).
  * **Critical / Exhausted (`#F87171`):** $U \ge 90\%$ (subtle pulsing dot only at `100%`).
  * **Stale / Disconnected:** Dimmed cached bar + subtle inline diagnostic action link (`Fix →`).
* Users can click any percentage value (or toggle in sidebar) to switch globally between **`% Used`** and **`% Left`**.

```text
Progress Meter with Pace Tick:
[████████████████████████|█████████░░░░░░░░░░░░░░]
                         ^
             2px vertical white pace tick (window elapsed %)
             Fill left of tick = safe · Fill past tick = burning fast
```

---

## 3. Window 1 — Windows System Tray Popover (`392 × ~496px`)

Frameless, anchored `12px` above the taskbar, zero vertical scrolling for 3 providers, instant cached render on click.

```text
╭───────────────────────────────────────────────────────────╮  14px radius, Acrylic/Mica
│  ◈ TokenPulse        ● 18s ago            [↻]  [📌]  [⤢]  │  Header (44px)
├───────────────────────────────────────────────────────────┤
│                                                           │
│  ╭─────────────────────────────────────────────────────╮  │
│  │ [✦] Gemini  [AI Pro]                Renews in 12d   │  │  Card 1
│  │                                                     │  │
│  │  5h Session              Resets in 2h 14m      28%  │  │
│  │  [███████░░░░░░|░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░]  │  │
│  │                                                     │  │
│  │  Weekly Quota            Resets Thu 00:00      41%  │  │
│  │  [███████████░░░░░░|░░░░░░░░░░░░░░░░░░░░░░░░░░░░░]  │  │
│  ╰─────────────────────────────────────────────────────╯  │
│                                                           │
│  ╭─────────────────────────────────────────────────────╮  │
│  │ [✺] Claude  [Pro]              ⚠ Renews in 3d       │  │  Card 2 (renewal alert)
│  │                                                     │  │
│  │  5h Session       +24% pace · 1h 05m left      84%  │  │
│  │  [████████████████████████|█████████░░░░░░░░░░░░░]  │  │
│  │                                                     │  │
│  │  Weekly Quota            Resets Mon 09:00      62%  │  │
│  │  [█████████████████████████|███░░░░░░░░░░░░░░░░░░]  │  │
│  ╰─────────────────────────────────────────────────────╯  │
│                                                           │
│  ╭─────────────────────────────────────────────────────╮  │
│  │ [◎] ChatGPT  [Business Team]        Renews in 21d   │  │  Card 3
│  │                                                     │  │
│  │  5h Session              Resets in 4h 40m      12%  │  │
│  │  [███|░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░░]  │  │
│  │                                                     │  │
│  │  Weekly Quota            Resets Sun 18:00      55%  │  │
│  │  [█████████████████████|██░░░░░░░░░░░░░░░░░░░░░░░]  │  │
│  ╰─────────────────────────────────────────────────────╯  │
│                                                           │
├───────────────────────────────────────────────────────────┤
│  Next reset: Claude 5h in 1h 05m   ·   Renew: Claude 3d   │  Footer (36px)
╰───────────────────────────────────────────────────────────╯
```

### Interaction Details
* **Header:** Live sync age pill (`18s ago`), Refresh button (rotates while fetching), Pin toggle (pauses hide-on-blur), Expand button (opens/focuses Dashboard).
* **Hover Tooltips:** Hovering any meter bar reveals exact used/left %, window elapsed %, exact local reset timestamp, and projected exhaustion time if burning ahead of pace.
* **Tray Hover Tooltip:** Hovering the Windows system tray icon previews `Gemini 28% · Claude 84% · ChatGPT 12%` without clicking.
* **Card Click:** Clicking a provider header jumps straight to that provider in the Expanded Dashboard.

---

## 4. Window 2 — Expanded Dashboard (`960 × 680px`)

Features a slim translucent left navigation rail (`204px` wide) with 4 tabs, plus global `% Used / % Left` toggle and manual sync at the bottom.

### Tab 1: Overview
* **Top KPI Strip (4 tiles):**
  1. **Tightest Quota** (e.g., `Claude · 5h Session — 16% left`)
  2. **Soonest Reset** (e.g., `1h 05m · Claude 5h`)
  3. **Next Renewal / Expiry** (e.g., `In 3 days · Claude Pro`)
  4. **Monthly AI Spend** (e.g., `$70.00 / mo · $840/yr`)
* **3 Wide Provider Detail Cards:**
  * Left side: Primary `8px` session & weekly bars with pace ticks, projected exhaustion line, active source pill (`WSL2 · Ubuntu` / `Windows Native`), and renewal/expiry badge.
  * Right side: Per-model / sub-pool micro-bars (`4px`) when exposed by the provider (e.g., Gemini Pro vs. Flash pools; Claude Sonnet vs. Opus weekly + Extra Usage; ChatGPT Codex + Code Review / Credits).

### Tab 2: Subscriptions & Renewals
Dedicated lifecycle manager filling the gap left by existing quota monitors:
* **Financial & Urgency Strip:** Normalized Monthly Cost, Annualized Run Rate, Upcoming Renewals/Expiries within 14 days.
* **Urgent Alert Banner:** Surfaces any subscription within its configured `alertDaysBefore` threshold (e.g., `7d` / `3d`) with `[Mark Renewed]` and `[Edit]` actions.
* **Subscription Ledger (Pre-seeded for Google AI Pro, Claude Pro, ChatGPT Business Team + custom additions):**
  * Shows Plan Name, Seat Count, Billing Cycle & Cost (`$20/mo`, `$30/mo × 1 seat`), Status Countdown (`Renews in 12d` vs. `Expires in 5d`), and an inline **Auto-Rollover** toggle.
  * **Edit Slide-Over Drawer:** Local date pickers (`YYYY-MM-DD`) for `Next Renewal Date` and optional hard `Plan Expiry Date`, Billing Cycle (`monthly`, `annual`, `quarterly`, `custom_days`, `one_time`), Lifecycle Mode (`auto_renew` vs. `fixed_expiry`), alert window (`1d`, `3d`, `7d`, `14d`), desktop toast toggle, and billing portal quick-link.

### Tab 3: History & Trends
* Timeframe toggle (`24h` | `7d` | `30d`) + provider filter pills.
* Smooth area/line chart of quota utilization over time (hairline gridlines, interactive `tabular-nums` crosshair tooltip).
* Efficiency summary cards: average weekly peak %, count of rate-limit hits over 30 days, and plan utilization insights.

### Tab 4: Connections & Diagnostics (Windows + WSL2)
* **Global Settings:** Polling cadence (`1m`, `3m`, `5m`, `Manual`), pause-when-idle toggle, notification toggles, launch-at-Windows-login toggle.
* **Per-Provider Connection Cards:** Displays discovered sources across `[Win11 Native]`, `[WSL2 · <Distro>]`, and `[Browser Bridge]`, masked account email/org, last probe latency & HTTP status, `[Test Connection]`, and `[Switch Active Source]`.
* **Safe Diagnostics Export:** `[Copy Sanitized Diagnostics JSON]` (automatically strips all tokens/emails).

---

## 5. Subscription Lifecycle Data Model & Rules

```ts
export type ProviderId = 'gemini' | 'claude' | 'chatgpt';
export type BillingCycle = 'monthly' | 'annual' | 'quarterly' | 'custom_days' | 'one_time';
export type LifecycleMode = 'auto_renew' | 'fixed_expiry';

export interface SubscriptionRecord {
  id: string;
  providerId: ProviderId;
  planName: string;              // "Google AI Pro" | "Claude Pro" | "ChatGPT Business Team"
  accountLabel?: string;
  status: 'active' | 'cancelled' | 'paused';
  amount: number;
  currency: string;              // "USD"
  seats: number;                 // Defaults to 1
  billingCycle: BillingCycle;
  customCycleDays?: number;
  lifecycleMode: LifecycleMode;
  autoRollover: boolean;         // Auto-advances nextRenewalDate when past due if auto_renew
  startDate?: string;            // YYYY-MM-DD (local calendar date)
  nextRenewalDate: string | null;
  planExpiryDate?: string | null;
  alerts: {
    enabled: boolean;
    alertDaysBefore: number;     // e.g., 7
    desktopNotification: boolean;
    lastNotifiedAt?: string | null;
  };
  manageUrl?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
}
```

### Key Date & Rollover Rules
1. **Local Midnight Math:** Always compute `daysRemaining` against the user's local calendar date (`YYYY-MM-DD`), never UTC timestamps, preventing timezone off-by-one bugs.
2. **Effective Date Precedence:** If `planExpiryDate` is set and is sooner than or equal to `nextRenewalDate` (or `lifecycleMode === 'fixed_expiry'`), the UI pill automatically displays `"Expires in Xd"` with escalating amber/rose urgency.
3. **End-of-Month Clamping:** When `autoRollover` advances monthly dates (e.g., Jan 31 → Feb 28), clamp cleanly to the last day of the target month.
