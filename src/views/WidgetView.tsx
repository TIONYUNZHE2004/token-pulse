import {
  AlertCircle,
  CalendarClock,
  GripVertical,
  LayoutGrid,
  Lock,
  Maximize2,
  Minimize2,
  RefreshCw,
  RotateCw,
  Unlock,
} from 'lucide-react';
import { type CSSProperties, useMemo, useState } from 'react';
import { ProviderIcon, Wordmark } from '../components/ProviderIcon';
import { computeSecondsRemaining, formatDurationCompact } from '../lib/pacing';
import { computeSubscriptionState } from '../lib/subscriptions';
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
}

function healthColor(percent: number): string {
  if (percent < 15) return 'var(--nb-ring-critical)';
  if (percent < 35) return 'var(--nb-ring-warn)';
  return 'var(--nb-ring-healthy)';
}

function lowestProviderRemaining(provider: ProviderQuotaSnapshot): number | null {
  let minVal: number | null = null;
  for (const g of provider.groups) {
    for (const w of [g.weeklyWindow, g.fiveHourWindow]) {
      if (!w) continue;
      minVal = minVal === null ? w.remainingPercent : Math.min(minVal, w.remainingPercent);
    }
  }
  return minVal;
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
  const pct = Math.round(Math.max(0, Math.min(100, win.remainingPercent)));
  const secs = computeSecondsRemaining(win, nowMs);
  const resetText =
    pct >= 100 && !secs
      ? 'FULL'
      : secs !== null
        ? formatDurationCompact(secs)
        : 'FULL';
  const fill = stale ? 'var(--nb-ink-subtle)' : healthColor(pct);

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
}: WidgetViewProps) {
  const [selectedGroups, setSelectedGroups] = useState<Record<string, string>>({});
  const effectiveMode: Exclude<WidgetMode, 'off'> =
    modeOverride ?? (state.settings.widgetMode === 'pill' ? 'pill' : 'desktop');
  const positionLocked = Boolean(state.settings.widgetLocked);

  const alpha = Math.max(0.3, Math.min(1, (state.settings.widgetOpacity ?? 78) / 100));
  const glassStyle = { '--nb-widget-alpha': String(alpha) } as CSSProperties;

  const soonestRefresh = useMemo(() => {
    let best: { label: string; secs: number } | null = null;
    for (const p of state.providers) {
      for (const g of p.groups) {
        for (const w of [g.fiveHourWindow, g.weeklyWindow]) {
          if (!w || Math.round(w.remainingPercent) >= 100) continue;
          const secs = computeSecondsRemaining(w, nowMs);
          if (secs !== null && (!best || secs < best.secs)) {
            best = { label: shortProviderCode(p.providerId), secs };
          }
        }
      }
    }
    return best;
  }, [state.providers, nowMs]);

  const soonestRenewal = useMemo(() => {
    let best: ReturnType<typeof computeSubscriptionState> | null = null;
    for (const sub of state.subscriptions) {
      if (sub.status !== 'active') continue;
      const c = computeSubscriptionState(sub, new Date(nowMs));
      if (c.daysRemaining === null) continue;
      if (!best || c.daysRemaining < (best.daysRemaining ?? Infinity)) best = c;
    }
    return best;
  }, [state.subscriptions, nowMs]);

  if (effectiveMode === 'pill') {
    const globalMin = state.providers.reduce<number | null>((acc, p) => {
      const v = lowestProviderRemaining(p);
      if (v === null) return acc;
      return acc === null ? v : Math.min(acc, v);
    }, null);
    const isCritical = globalMin !== null && globalMin < 15;

    return (
      <div
        style={glassStyle}
        className="w-full h-full rounded-full nb-widget-glass px-2.5 flex items-center justify-between gap-2 select-none overflow-hidden"
      >
        {/* Drag Handle + Status Pulse */}
        <div
          data-tauri-drag-region={positionLocked ? undefined : true}
          title={positionLocked ? 'Position locked' : 'Drag to move Floating Pill'}
          className={`flex items-center gap-1 pl-0.5 pr-0.5 py-1.5 shrink-0 ${
            positionLocked ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'
          }`}
        >
          {!positionLocked && (
            <GripVertical className="w-3.5 h-3.5 nb-ink-subtle pointer-events-none" />
          )}
          <span
            className={`w-2 h-2 rounded-full pointer-events-none ${isCritical ? 'nb-led-pulse' : ''}`}
            style={{
              background:
                globalMin === null ? 'var(--nb-ink-subtle)' : healthColor(globalMin),
              boxShadow:
                globalMin !== null ? `0 0 8px ${healthColor(globalMin)}` : undefined,
            }}
          />
        </div>

        {/* 3 Compact Live Quota Chips — guaranteed single-line, zero overflow */}
        <div className="flex items-center gap-1.5 flex-1 justify-center min-w-0">
          {state.providers.map((p) => {
            const low = lowestProviderRemaining(p);
            const pct = low !== null ? Math.round(low) : null;
            const color = pct !== null ? healthColor(pct) : 'var(--nb-ink-subtle)';
            const tooltip =
              p.groups.length > 0
                ? `${p.displayName}: ${p.groups
                    .map((g) => {
                      const wk = g.weeklyWindow ? `W ${Math.round(g.weeklyWindow.remainingPercent)}%` : '';
                      const fh = g.fiveHourWindow ? `5h ${Math.round(g.fiveHourWindow.remainingPercent)}%` : '';
                      return `${g.title} (${[wk, fh].filter(Boolean).join(' · ')})`;
                    })
                    .join(' | ')}`
                : `${p.displayName}: ${p.lastError ?? 'Not connected'}`;

            return (
              <button
                key={p.providerId}
                type="button"
                title={tooltip}
                onClick={() => onOpenDashboard('overview')}
                className="nb-widget-card rounded-full px-2.5 py-1 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer hover:brightness-110 transition-all"
              >
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ background: color }}
                />
                <span className="font-mono text-[10.5px] font-bold nb-ink-muted leading-none">
                  {shortProviderCode(p.providerId)}
                </span>
                <span className="font-mono text-[11px] font-extrabold nb-ink tabular-nums leading-none">
                  {pct !== null ? `${pct}%` : '--'}
                </span>
              </button>
            );
          })}
        </div>

        {/* Expand to Desktop HUD / Refresh */}
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            title="Switch to Desktop HUD"
            onClick={() => onSetWidgetMode('desktop')}
            className="w-7 h-7 rounded-full flex items-center justify-center nb-ink-muted hover:nb-ink hover:bg-white/10 transition-colors cursor-pointer"
          >
            <LayoutGrid className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            title="Sync now"
            disabled={refreshing}
            onClick={onRefresh}
            className="w-7 h-7 rounded-full flex items-center justify-center nb-ink-muted hover:nb-ink hover:bg-white/10 transition-colors cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>
    );
  }

  // Desktop Wallpaper HUD Mode
  return (
    <div
      style={glassStyle}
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
            title="Switch to Floating Pill"
            onClick={() => onSetWidgetMode('pill')}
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
        <button
          type="button"
          onClick={() => onOpenDashboard('subscriptions')}
          className="inline-flex items-center gap-1.5 cursor-pointer shrink-0 nb-ink-muted hover:nb-ink"
          style={{
            color:
              soonestRenewal &&
              (soonestRenewal.urgency === 'urgent' || soonestRenewal.urgency === 'expired')
                ? 'var(--nb-vermilion)'
                : undefined,
          }}
        >
          <CalendarClock className="w-3 h-3" />
          {soonestRenewal
            ? `${soonestRenewal.record.planName.split(' ')[0].toUpperCase()} ${soonestRenewal.daysRemaining}D`
            : 'RENEWALS'}
        </button>
      </footer>
    </div>
  );
}
