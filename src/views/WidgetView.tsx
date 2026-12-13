import {
  AlertCircle,
  GripVertical,
  LayoutGrid,
  Lock,
  Maximize2,
  Minimize2,
  RefreshCw,
  RotateCw,
  Unlock,
} from 'lucide-react';
import { type CSSProperties, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PROVIDER_META, ProviderIcon, Wordmark } from '../components/ProviderIcon';
import { latestProviderSync, providerStatus, StatusChip } from '../components/StatusChip';
import { computeSecondsRemaining, displayPercent, formatDurationCompact, formatRelativeAge } from '../lib/pacing';
import type {
  AppStatePayload,
  ProviderId,
  ProviderQuotaSnapshot,
  QuotaWindow,
  WidgetMode,
} from '../types/models';
import type { DashboardTab } from './DashboardView';

interface WidgetViewProps {
  state: AppStatePayload;
  modeOverride?: Exclude<WidgetMode, 'off'>;
  refreshing: boolean;
  nowMs: number;
  onRefresh: () => void;
  onSetWidgetMode: (mode: WidgetMode) => void;
  onToggleLock: () => void;
  onOpenDashboard: (tab?: DashboardTab) => void;
  /** Desktop HUD is docked to the right screen edge with auto-hide on. */
  edgeDocked?: boolean;
  /** Docked HUD is tucked away: only the edge strip is on screen. */
  edgeHidden?: boolean;
  /** Ask the backend to show (`true`) or tuck away (`false`) the docked HUD. */
  onEdgePeek?: (reveal: boolean) => void;
}

/** Mouse must rest on the edge strip this long before the HUD slides out, so aiming for a
 *  maximized app's scrollbar at the screen edge does not pop it open. */
const EDGE_REVEAL_DWELL_MS = 200;
/** After the mouse leaves the docked HUD, wait this long before tucking it away. */
const EDGE_HIDE_DELAY_MS = 700;
/** When the HUD is (re)docked or loads docked, tuck it away after this long if untouched. */
const EDGE_INITIAL_HIDE_MS = 1500;

function healthColor(percent: number): string {
  if (percent < 15) return 'var(--nb-ring-critical)';
  if (percent < 35) return 'var(--nb-ring-warn)';
  return 'var(--nb-ring-healthy)';
}

/** "Gemini Models" -> "Gemini", "Claude & GPT Models" -> "C&G": fits the 8.5px deck caption. */
function shortPoolName(title: string): string {
  const t = title.replace(/ Models$/i, '').trim();
  if (t.length <= 7) return t;
  return t
    .split(/\s+/)
    .map((w) => (w === '&' ? '&' : w[0]?.toUpperCase() ?? ''))
    .join('');
}

/**
 * Lowest weekly, 5-hour and overall remaining % across all of a provider's pools.
 * `lowestSource` names the pool and window behind `lowest` when there is more than one pool.
 */
function summarizeProviderWindows(provider: ProviderQuotaSnapshot): {
  lowest: number | null;
  weekly: number | null;
  fiveHour: number | null;
  lowestSource: string | null;
} {
  let lowest: number | null = null;
  let weekly: number | null = null;
  let fiveHour: number | null = null;
  let lowestSource: string | null = null;
  const multi = provider.groups.length > 1;
  for (const g of provider.groups) {
    for (const [w, kind] of [
      [g.weeklyWindow, 'W'],
      [g.fiveHourWindow, '5h'],
    ] as const) {
      if (!w) continue;
      const v = w.remainingPercent;
      if (kind === 'W') weekly = weekly === null ? v : Math.min(weekly, v);
      else fiveHour = fiveHour === null ? v : Math.min(fiveHour, v);
      if (lowest === null || v < lowest) {
        lowest = v;
        lowestSource = multi ? `${shortPoolName(g.title)} ${kind}` : null;
      }
    }
  }
  return { lowest, weekly, fiveHour, lowestSource };
}

function buildProviderTooltip(provider: ProviderQuotaSnapshot, nowMs: number): string {
  const status = providerStatus(provider);
  const prefix = status ? `[${status.label}] ` : '';
  if (provider.groups.length === 0) {
    return `${provider.displayName}: ${provider.lastError ?? 'Not connected'}`;
  }
  const parts = provider.groups.map((g) => {
    const segs: string[] = [];
    if (g.weeklyWindow) {
      const pct = displayPercent(g.weeklyWindow.remainingPercent);
      const secs = computeSecondsRemaining(g.weeklyWindow, nowMs);
      segs.push(`Weekly ${pct}%${secs ? ` (${formatDurationCompact(secs)})` : ''}`);
    }
    if (g.fiveHourWindow) {
      const pct = displayPercent(g.fiveHourWindow.remainingPercent);
      const secs = computeSecondsRemaining(g.fiveHourWindow, nowMs);
      segs.push(`5h ${pct}%${secs ? ` (${formatDurationCompact(secs)})` : ''}`);
    }
    return provider.groups.length > 1 ? `${g.title}: ${segs.join(' · ')}` : segs.join(' · ');
  });
  const { lowest, lowestSource } = summarizeProviderWindows(provider);
  const headline =
    lowest !== null && lowestSource ? ` (showing lowest: ${lowestSource} ${displayPercent(lowest)}%)` : '';
  return `${prefix}${provider.displayName}${headline} — ${parts.join(' | ')}`;
}

function shortProviderCode(id: ProviderId): string {
  if (id === 'antigravity') return 'AG';
  if (id === 'claude') return 'CL';
  return 'GPT';
}

function CompactGauge({
  label,
  window: win,
  nowMs,
  stale,
}: {
  label: string;
  window: QuotaWindow;
  nowMs: number;
  stale: boolean;
}) {
  const pct = displayPercent(win.remainingPercent);
  const secs = computeSecondsRemaining(win, nowMs);
  const resetText =
    win.remainingPercent >= 100 ? 'FULL' : secs !== null ? formatDurationCompact(secs) : '—';
  const fill = stale ? 'var(--nb-ink-subtle)' : healthColor(win.remainingPercent);

  return (
    <div className="nb-widget-well rounded-[10px] px-2.5 py-1.5 min-w-0">
      <div className="flex items-center justify-between gap-1.5 leading-none">
        <span className="font-mono text-[9.5px] font-bold tracking-wider uppercase nb-ink-muted">
          {label}
        </span>
        <span className="font-mono text-[9.5px] font-semibold nb-ink-subtle tabular-nums truncate">
          {resetText}
        </span>
      </div>
      <div className="mt-1 flex items-baseline justify-between gap-2">
        <span className="font-display text-[22px] font-extrabold leading-none tabular-nums nb-ink whitespace-nowrap">
          {pct}
          <span className="text-[12px] font-bold nb-ink-muted ml-0.5">%</span>
        </span>
        <div className="flex-1 h-1.5 rounded-full overflow-hidden bg-black/25">
          <div
            className="h-full rounded-full transition-all duration-500"
            style={{ width: `${pct}%`, background: fill }}
          />
        </div>
      </div>
    </div>
  );
}

export function WidgetView({
  state,
  modeOverride,
  refreshing,
  nowMs,
  onRefresh,
  onSetWidgetMode,
  onToggleLock,
  onOpenDashboard,
  edgeDocked = false,
  edgeHidden = false,
  onEdgePeek,
}: WidgetViewProps) {
  const [selectedGroups, setSelectedGroups] = useState<Record<string, string>>({});

  // ---- Right-edge auto-hide (Desktop HUD only) ---------------------------------------
  const hovered = useRef(false);
  const hideTimer = useRef<number | null>(null);
  const revealTimer = useRef<number | null>(null);
  const clearEdgeTimers = useCallback(() => {
    if (hideTimer.current !== null) window.clearTimeout(hideTimer.current);
    if (revealTimer.current !== null) window.clearTimeout(revealTimer.current);
    hideTimer.current = null;
    revealTimer.current = null;
  }, []);
  const scheduleHide = useCallback(
    (delayMs: number) => {
      if (hideTimer.current !== null) window.clearTimeout(hideTimer.current);
      hideTimer.current = window.setTimeout(() => {
        hideTimer.current = null;
        if (!hovered.current) onEdgePeek?.(false);
      }, delayMs);
    },
    [onEdgePeek]
  );
  // Tuck away shortly after docking (or after loading docked) unless the mouse is on it
  useEffect(() => {
    if (edgeDocked && !edgeHidden && !hovered.current) scheduleHide(EDGE_INITIAL_HIDE_MS);
    return clearEdgeTimers;
    // Only re-arm when the dock state itself changes, not on every hidden/shown flip
  }, [edgeDocked]);
  const handleEdgeEnter = () => {
    hovered.current = true;
    if (!edgeDocked) return;
    if (hideTimer.current !== null) {
      window.clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
    if (edgeHidden && revealTimer.current === null) {
      revealTimer.current = window.setTimeout(() => {
        revealTimer.current = null;
        if (hovered.current) onEdgePeek?.(true);
      }, EDGE_REVEAL_DWELL_MS);
    }
  };
  const handleEdgeLeave = () => {
    hovered.current = false;
    if (revealTimer.current !== null) {
      window.clearTimeout(revealTimer.current);
      revealTimer.current = null;
    }
    if (edgeDocked && !edgeHidden) scheduleHide(EDGE_HIDE_DELAY_MS);
  };
  const effectiveMode: Exclude<WidgetMode, 'off'> =
    modeOverride ??
    (state.settings.widgetMode === 'deck' || state.settings.widgetMode === 'capsule'
      ? state.settings.widgetMode
      : 'desktop');
  const positionLocked = Boolean(state.settings.widgetLocked);

  const rawAlpha = Math.max(0.3, Math.min(1, (state.settings.widgetOpacity ?? 78) / 100));
  // Floating modes (Deck & Capsule) sit over busy terminals/IDEs, so boost base contrast floor
  const floatingAlpha = Math.max(0.88, rawAlpha);
  const hudGlassStyle = { '--nb-widget-alpha': String(rawAlpha) } as CSSProperties;
  const floatingGlassStyle = { '--nb-widget-alpha': String(floatingAlpha) } as CSSProperties;

  const soonestRefresh = useMemo(() => {
    let best: { label: string; secs: number } | null = null;
    for (const p of state.providers) {
      for (const g of p.groups) {
        for (const w of [g.fiveHourWindow, g.weeklyWindow]) {
          if (!w || w.remainingPercent >= 100) continue;
          const secs = computeSecondsRemaining(w, nowMs);
          if (secs !== null && (!best || secs < best.secs)) {
            best = { label: shortProviderCode(p.providerId), secs };
          }
        }
      }
    }
    return best;
  }, [state.providers, nowMs]);

  // =========================================================================
  // OPTION C: MICRO CORNER CAPSULE (34px pill, hover-reveal actions)
  // =========================================================================
  if (effectiveMode === 'capsule') {
    return (
      <div className="w-full h-full flex items-center justify-end pr-0.5 select-none">
        <div
          style={floatingGlassStyle}
          className="group h-[34px] rounded-full nb-widget-glass px-2 flex items-center gap-1.5 shadow-[0_6px_18px_rgba(0,0,0,0.45)] overflow-hidden"
        >
          {/* Drag grip or position lock button */}
          {positionLocked ? (
            <button
              type="button"
              title="Position locked — click to unlock dragging"
              onClick={onToggleLock}
              className="w-4 h-4 flex items-center justify-center shrink-0 cursor-pointer"
              style={{ color: 'var(--nb-accent)' }}
            >
              <Lock className="w-3 h-3" />
            </button>
          ) : (
            <div
              data-tauri-drag-region
              title="Drag to move Micro Capsule"
              className="flex items-center justify-center py-1 pr-0.5 cursor-grab active:cursor-grabbing shrink-0"
            >
              <GripVertical className="w-3 h-3 nb-ink-subtle pointer-events-none" />
            </div>
          )}

          {/* 3 Ultra-minimal Brand Dot + % Readouts */}
          <div className="flex items-center gap-2 shrink-0">
            {state.providers.map((p, idx) => {
              const { lowest } = summarizeProviderWindows(p);
              const pct = lowest !== null ? displayPercent(lowest) : null;
              const isCrit = lowest !== null && lowest < 15;
              const notLive = providerStatus(p) !== null;
              const dotColor = isCrit
                ? 'var(--nb-ring-critical)'
                : PROVIDER_META[p.providerId].accent;

              return (
                <div key={p.providerId} className="flex items-center gap-2 shrink-0">
                  {idx > 0 && (
                    <span
                      className="w-px h-3 shrink-0"
                      style={{ background: 'var(--nb-stroke-divider)' }}
                    />
                  )}
                  <button
                    type="button"
                    title={buildProviderTooltip(p, nowMs)}
                    onClick={() => onOpenDashboard('overview')}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer hover:brightness-125 transition-all"
                  >
                    <span
                      className={`font-mono text-[9.5px] font-extrabold leading-none shrink-0 ${isCrit ? 'nb-led-pulse' : ''}`}
                      style={{ color: dotColor }}
                    >
                      {shortProviderCode(p.providerId)}
                    </span>
                    <span
                      className={`font-mono text-[11.5px] font-extrabold tabular-nums leading-none ${notLive ? 'opacity-50' : ''}`}
                      style={{ color: isCrit ? 'var(--nb-ring-critical)' : 'var(--nb-ink)' }}
                    >
                      {pct !== null ? `${pct}%` : '--'}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>

          {/* Hover-Reveal Action Nub (Zero visual clutter at rest) */}
          <div className="flex items-center overflow-hidden max-w-0 opacity-0 group-hover:max-w-[58px] group-hover:opacity-100 transition-all duration-200 ease-out shrink-0">
            <span
              className="w-px h-3.5 mx-1.5 shrink-0"
              style={{ background: 'var(--nb-stroke-divider)' }}
            />
            <button
              type="button"
              title="Switch to Dual-Bar Deck"
              onClick={() => onSetWidgetMode('deck')}
              className="w-5 h-5 rounded-full flex items-center justify-center nb-ink-muted hover:nb-ink hover:bg-white/10 transition-colors cursor-pointer shrink-0"
            >
              <LayoutGrid className="w-3 h-3" />
            </button>
            <button
              type="button"
              title="Sync quotas now"
              disabled={refreshing}
              onClick={onRefresh}
              className="w-5 h-5 rounded-full flex items-center justify-center nb-ink-muted hover:nb-ink hover:bg-white/10 transition-colors cursor-pointer disabled:opacity-50 shrink-0 ml-0.5"
            >
              <RefreshCw className={`w-3 h-3 ${refreshing ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // OPTION B: DUAL-BAR TELEMETRY DECK (48px squircle deck, Weekly + 5h live)
  // =========================================================================
  if (effectiveMode === 'deck') {
    return (
      <div
        style={floatingGlassStyle}
        className="w-full h-full rounded-[14px] nb-widget-glass px-2 py-1 flex items-center justify-between gap-1.5 select-none overflow-hidden shadow-[0_8px_22px_rgba(0,0,0,0.45)]"
      >
        {/* Drag Handle or Position Lock */}
        {positionLocked ? (
          <button
            type="button"
            title="Position locked — click to unlock dragging"
            onClick={onToggleLock}
            className="w-5 h-7 rounded-[7px] flex items-center justify-center shrink-0 hover:bg-white/10 transition-colors cursor-pointer"
            style={{ color: 'var(--nb-accent)' }}
          >
            <Lock className="w-3.5 h-3.5" />
          </button>
        ) : (
          <div
            data-tauri-drag-region
            title="Drag to move Dual-Bar Deck"
            className="w-4 h-7 flex items-center justify-center cursor-grab active:cursor-grabbing shrink-0"
          >
            <GripVertical className="w-3.5 h-3.5 nb-ink-subtle pointer-events-none" />
          </div>
        )}

        {/* 3 Dual-Bar Provider Slots */}
        <div className="flex items-center gap-1.5 flex-1 min-w-0 justify-center">
          {state.providers.map((p) => {
            const { lowest, weekly, fiveHour, lowestSource } = summarizeProviderWindows(p);
            const primaryPct = lowest !== null ? displayPercent(lowest) : null;
            const wkPct = weekly !== null ? displayPercent(weekly) : null;
            const fhPct = fiveHour !== null ? displayPercent(fiveHour) : null;
            const isCrit = lowest !== null && lowest < 15;
            const notLive = providerStatus(p) !== null;
            const brandHex = PROVIDER_META[p.providerId].accent;
            const wkBarColor =
              weekly !== null && weekly < 35 ? healthColor(weekly) : brandHex;
            const fhBarColor =
              fiveHour !== null ? healthColor(fiveHour) : 'var(--nb-ink-subtle)';

            return (
              <button
                key={p.providerId}
                type="button"
                title={buildProviderTooltip(p, nowMs)}
                onClick={() => onOpenDashboard('overview')}
                className="nb-widget-card rounded-[9px] px-1.5 py-1 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer hover:brightness-110 transition-all"
                style={{
                  borderColor: isCrit ? 'var(--nb-ring-critical)' : undefined,
                }}
              >
                <ProviderIcon providerId={p.providerId} size="xs" />

                <div className={`flex flex-col gap-0.5 text-left ${notLive ? 'opacity-50' : ''}`}>
                  {/* Top row: primary % + stacked dual micro-bars */}
                  <div className="flex items-center gap-1.5 leading-none">
                    <span
                      className="font-display text-[15px] font-extrabold tabular-nums leading-none w-[29px]"
                      style={{
                        color: isCrit ? 'var(--nb-ring-critical)' : 'var(--nb-ink)',
                      }}
                    >
                      {primaryPct !== null ? `${primaryPct}%` : '--'}
                    </span>

                    <div className="flex flex-col gap-[2.5px] w-[26px]">
                      <div className="h-[3px] w-full rounded-full overflow-hidden bg-black/30">
                        <div
                          className="h-full rounded-full transition-all duration-500"
                          style={{
                            width: `${wkPct ?? 0}%`,
                            background: wkBarColor,
                          }}
                        />
                      </div>
                      <div className="h-[3px] w-full rounded-full overflow-hidden bg-black/30">
                        <div
                          className="h-full rounded-full transition-all duration-500"
                          style={{
                            width: `${fhPct ?? 0}%`,
                            background: fhBarColor,
                          }}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Bottom row: where the headline % comes from (multi-pool) or W xx · 5h xx */}
                  <div className="font-mono text-[8.5px] font-semibold nb-ink-subtle tabular-nums leading-none">
                    {lowestSource
                      ? `low: ${lowestSource}`
                      : wkPct !== null || fhPct !== null
                        ? `W ${wkPct ?? '--'} · 5h ${fhPct ?? '--'}`
                        : 'Not linked'}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Hairline Divider + Compact Controls */}
        <span
          className="w-px h-5 shrink-0"
          style={{ background: 'var(--nb-stroke-divider)' }}
        />

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            title="Switch to Micro Capsule"
            onClick={() => onSetWidgetMode('capsule')}
            className="w-6 h-6 rounded-[7px] flex items-center justify-center nb-ink-muted hover:nb-ink hover:bg-white/10 transition-colors cursor-pointer"
          >
            <Minimize2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Switch to Desktop HUD"
            onClick={() => onSetWidgetMode('desktop')}
            className="w-6 h-6 rounded-[7px] flex items-center justify-center nb-ink-muted hover:nb-ink hover:bg-white/10 transition-colors cursor-pointer"
          >
            <LayoutGrid className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Sync quotas now"
            disabled={refreshing}
            onClick={onRefresh}
            className="w-6 h-6 rounded-[7px] flex items-center justify-center nb-ink-muted hover:nb-ink hover:bg-white/10 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>
    );
  }

  // =========================================================================
  // DESKTOP HUD MODE (floats above apps; can dock to the right screen edge)
  // =========================================================================
  if (edgeDocked && edgeHidden) {
    // Tucked away: only the window's leftmost 6px are on screen, so draw a strip there.
    // One segment per provider, coloured by its lowest remaining quota.
    return (
      <div
        className="w-full h-full select-none"
        onPointerEnter={handleEdgeEnter}
        onPointerLeave={handleEdgeLeave}
        title={`${state.providers.map((p) => buildProviderTooltip(p, nowMs)).join('\n')}\n\nHover to show TokenPulse`}
      >
        <div
          className="h-full w-[6px] rounded-l-[4px] flex flex-col items-center justify-center gap-[3px]"
          style={{ background: 'rgba(14, 14, 17, 0.82)' }}
        >
          {state.providers.map((p) => {
            const { lowest } = summarizeProviderWindows(p);
            const color =
              lowest === null || providerStatus(p) !== null
                ? 'var(--nb-ink-subtle)'
                : healthColor(lowest);
            return (
              <span
                key={p.providerId}
                className="w-[4px] h-[28px] rounded-full"
                style={{ background: color }}
              />
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div
      style={hudGlassStyle}
      onPointerEnter={handleEdgeEnter}
      onPointerLeave={handleEdgeLeave}
      className="w-full h-full rounded-[20px] nb-widget-glass flex flex-col overflow-hidden select-none"
    >
      {/* Draggable Header Bar (dragging pauses when position-locked; all buttons stay clickable) */}
      <header
        data-tauri-drag-region={positionLocked ? undefined : true}
        className={`h-10 px-3 flex items-center justify-between gap-2 shrink-0 border-b ${
          positionLocked ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'
        }`}
        style={{ borderColor: 'var(--nb-stroke-divider)' }}
      >
        <div
          data-tauri-drag-region={positionLocked ? undefined : true}
          className="flex items-center gap-1.5 min-w-0"
        >
          {!positionLocked && (
            <GripVertical className="w-3.5 h-3.5 nb-ink-subtle shrink-0 pointer-events-none" />
          )}
          <div className="pointer-events-none">
            <Wordmark size={15} />
          </div>
          {state.isSampleData && (
            <span className="nb-widget-well px-1.5 py-0.5 rounded font-mono text-[9px] font-bold nb-ink-subtle pointer-events-none">
              SAMPLE
            </span>
          )}
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            title="Switch to Dual-Bar Deck"
            onClick={() => onSetWidgetMode('deck')}
            className="w-6 h-6 rounded-[7px] flex items-center justify-center nb-ink-muted hover:nb-ink hover:bg-white/10 transition-colors cursor-pointer"
          >
            <Minimize2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title={
              positionLocked
                ? 'Position locked — click to unlock dragging'
                : 'Lock widget position (disables dragging)'
            }
            onClick={onToggleLock}
            className="w-6 h-6 rounded-[7px] flex items-center justify-center hover:bg-white/10 transition-colors cursor-pointer"
            style={{
              color: positionLocked ? 'var(--nb-accent)' : 'var(--nb-ink-muted)',
            }}
          >
            {positionLocked ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            title="Sync quotas now"
            disabled={refreshing}
            onClick={onRefresh}
            className="w-6 h-6 rounded-[7px] flex items-center justify-center nb-ink-muted hover:nb-ink hover:bg-white/10 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            title="Open full Dashboard"
            onClick={() => onOpenDashboard('overview')}
            className="w-6 h-6 rounded-[7px] flex items-center justify-center nb-ink-muted hover:nb-ink hover:bg-white/10 transition-colors cursor-pointer"
          >
            <Maximize2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* 3 Compact Live Subscription Cards */}
      <div className="flex-1 min-h-0 p-2.5 space-y-2 overflow-y-auto">
        {state.providers.map((provider) => {
          const multi = provider.groups.length > 1;
          const activeGroupId = selectedGroups[provider.providerId] ?? provider.groups[0]?.id;
          const visibleGroup =
            provider.groups.find((g) => g.id === activeGroupId) ?? provider.groups[0];

          return (
            <section
              key={provider.providerId}
              className="nb-widget-card rounded-[14px] p-2.5 space-y-2"
            >
              <div className="flex items-center justify-between gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => onOpenDashboard('overview')}
                  className="flex items-center gap-2 min-w-0 cursor-pointer"
                >
                  <ProviderIcon providerId={provider.providerId} size="sm" />
                  <span className="text-[13px] font-extrabold tracking-tight nb-ink truncate">
                    {provider.displayName}
                  </span>
                  <StatusChip provider={provider} className="text-[8.5px] px-1.5" />
                </button>

                {multi ? (
                  <div className="nb-widget-well rounded-[8px] p-0.5 flex items-center gap-0.5 shrink-0">
                    {provider.groups.map((g) => {
                      const active = g.id === activeGroupId;
                      return (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() =>
                            setSelectedGroups((prev) => ({
                              ...prev,
                              [provider.providerId]: g.id,
                            }))
                          }
                          className={`px-1.5 py-0.5 rounded-[6px] text-[10px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                            active ? 'nb-ink bg-white/15' : 'nb-ink-subtle hover:nb-ink-muted'
                          }`}
                        >
                          {g.title.replace(' Models', '')}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <span className="font-mono text-[9.5px] font-bold uppercase nb-ink-subtle shrink-0">
                    {provider.planBadge}
                  </span>
                )}
              </div>

              {visibleGroup ? (
                <div className="grid grid-cols-2 gap-1.5">
                  {visibleGroup.weeklyWindow && (
                    <CompactGauge
                      label="Weekly"
                      window={visibleGroup.weeklyWindow}
                      nowMs={nowMs}
                      stale={provider.stale}
                    />
                  )}
                  {visibleGroup.fiveHourWindow && (
                    <CompactGauge
                      label="5-Hour"
                      window={visibleGroup.fiveHourWindow}
                      nowMs={nowMs}
                      stale={provider.stale}
                    />
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => onOpenDashboard('connections')}
                  className="w-full nb-widget-well rounded-[10px] px-2.5 py-2 flex items-center gap-2 text-left text-[11.5px] nb-ink-muted cursor-pointer"
                >
                  <AlertCircle
                    className="w-3.5 h-3.5 shrink-0"
                    style={{ color: 'var(--nb-ring-warn)' }}
                  />
                  <span className="truncate">
                    {provider.lastError ?? 'Not connected — open Sources'}
                  </span>
                </button>
              )}
            </section>
          );
        })}
      </div>

      {/* Slim Telemetry Footer */}
      <footer
        className="h-8 px-3 flex items-center justify-between font-mono text-[10.5px] font-bold tabular-nums shrink-0 border-t"
        style={{ borderColor: 'var(--nb-stroke-divider)' }}
      >
        <span className="inline-flex items-center gap-1.5 nb-ink-muted truncate">
          <RotateCw className="w-3 h-3" />
          {soonestRefresh
            ? `${soonestRefresh.label} ${formatDurationCompact(soonestRefresh.secs)}`
            : 'ALL FULL'}
        </span>
        <span className="nb-ink-subtle shrink-0">
          {latestProviderSync(state.providers)
            ? `SYNCED ${formatRelativeAge(latestProviderSync(state.providers), nowMs).toUpperCase()}`
            : 'NOT SYNCED'}
        </span>
      </footer>
    </div>
  );
}
