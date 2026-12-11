import { AlertCircle, Maximize2, Palette, Pin, RefreshCw, RotateCw, Volume2, VolumeX } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Keycap, Rocker } from '../components/NotBoringPrimitives';
import { ProviderIcon, Wordmark } from '../components/ProviderIcon';
import { QuotaTile } from '../components/QuotaDial';
import { latestProviderSync, providerStatus, StatusChip } from '../components/StatusChip';
import { computeSecondsRemaining, formatDurationCompact, formatRelativeAge } from '../lib/pacing';
import type { AppStatePayload } from '../types/models';
import type { DashboardTab } from './DashboardView';

interface PopoverViewProps {
  state: AppStatePayload;
  refreshing: boolean;
  nowMs: number;
  popKey: number;
  onRefresh: () => void;
  onTogglePin: () => void;
  onToggleSound: () => void;
  onCycleSkin: () => void;
  onOpenDashboard: (tab?: DashboardTab) => void;
}

export function PopoverView({
  state,
  refreshing,
  nowMs,
  popKey,
  onRefresh,
  onTogglePin,
  onToggleSound,
  onCycleSkin,
  onOpenDashboard,
}: PopoverViewProps) {
  const soonestRefresh = useMemo(() => {
    let best: { label: string; secs: number } | null = null;
    for (const p of state.providers) {
      for (const g of p.groups) {
        for (const w of [g.fiveHourWindow, g.weeklyWindow]) {
          if (!w || Math.round(w.remainingPercent) >= 100) continue;
          const secs = computeSecondsRemaining(w, nowMs);
          if (secs !== null && (!best || secs < best.secs)) {
            best = { label: p.providerId === 'antigravity' ? 'AG' : p.providerId === 'claude' ? 'CL' : 'GPT', secs };
          }
        }
      }
    }
    return best;
  }, [state.providers, nowMs]);

  const [selectedGroups, setSelectedGroups] = useState<Record<string, string>>({});
  const soundOn = state.settings.soundEnabled;

  return (
    <div className="w-full h-full rounded-[22px] nb-chassis nb-grain flex flex-col overflow-hidden select-none">
      {/* Header: wordmark + physical keycap cluster */}
      <header className="h-14 px-3.5 flex items-center justify-between gap-2 shrink-0 min-w-0">
        <div className="flex items-center gap-2">
          <Wordmark size={20} />
          {state.isSampleData && (
            <span className="nb-well px-1.5 py-0.5 rounded-[6px] font-mono text-[10px] font-bold nb-ink-subtle">
              SAMPLE
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <Keycap
            title={soundOn ? 'Mute tactile sounds' : 'Enable tactile sounds'}
            onClick={onToggleSound}
            led={soundOn ? 'var(--nb-ring-healthy)' : null}
          >
            {soundOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
          </Keycap>
          <Keycap title="Swap skin" onClick={onCycleSkin}>
            <Palette className="w-3.5 h-3.5" />
          </Keycap>
          <Keycap title="Pin popover" onClick={onTogglePin} pressed={state.popoverPinned} led={state.popoverPinned ? 'var(--nb-ring-warn)' : null}>
            <Pin className="w-3.5 h-3.5" />
          </Keycap>
          <Keycap title="Open dashboard" onClick={() => onOpenDashboard('overview')}>
            <Maximize2 className="w-3.5 h-3.5" />
          </Keycap>
          <Keycap title="Sync now" accent onClick={onRefresh} disabled={refreshing}>
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          </Keycap>
        </div>
      </header>

      {/* Provider cartridges */}
      <div className="flex-1 min-h-0 px-3 pb-3 space-y-2.5 overflow-y-auto">
        {state.providers.map((provider, idx) => {
          const multi = provider.groups.length > 1;
          const activeGroupId = selectedGroups[provider.providerId] ?? provider.groups[0]?.id;
          const visibleGroup =
            provider.groups.find((g) => g.id === activeGroupId) ?? provider.groups[0];

          return (
            <section
              key={`${provider.providerId}-${popKey}`}
              className={`nb-module rounded-[18px] p-3 space-y-2 ${popKey > 0 ? 'nb-pop' : 'nb-rise'}`}
              style={{ animationDelay: `${idx * 45}ms` }}
            >
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onOpenDashboard('overview')}
                  className="flex items-center gap-2 min-w-0 cursor-pointer"
                >
                  <ProviderIcon providerId={provider.providerId} />
                  <span className="text-[14.5px] font-extrabold tracking-tight nb-ink whitespace-nowrap">
                    {provider.displayName}
                  </span>
                </button>
                {providerStatus(provider) ? (
                  <StatusChip provider={provider} />
                ) : (
                  <span className="nb-well px-2 py-0.5 rounded-[7px] font-mono text-[10px] font-bold uppercase nb-ink-muted whitespace-nowrap shrink-0">
                    {provider.planBadge}
                  </span>
                )}
              </div>

              {multi && (
                <Rocker
                  options={provider.groups.map((g) => ({
                    value: g.id,
                    label: g.title.replace(' Models', ''),
                  }))}
                  value={activeGroupId ?? ''}
                  onChange={(id) =>
                    setSelectedGroups((prev) => ({ ...prev, [provider.providerId]: id }))
                  }
                />
              )}

              {visibleGroup ? (
                <div className="grid grid-cols-2 gap-2">
                  {visibleGroup.weeklyWindow && (
                    <QuotaTile window={visibleGroup.weeklyWindow} stale={provider.stale} nowMs={nowMs} />
                  )}
                  {visibleGroup.fiveHourWindow && (
                    <QuotaTile window={visibleGroup.fiveHourWindow} stale={provider.stale} nowMs={nowMs} />
                  )}
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => onOpenDashboard('connections')}
                  className="w-full nb-well rounded-[14px] px-3 py-3 flex items-center gap-2 text-left text-[13px] nb-ink-muted cursor-pointer"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" style={{ color: 'var(--nb-ring-warn)' }} />
                  <span className="truncate">{provider.lastError ?? 'Not connected — tap to connect'}</span>
                </button>
              )}
            </section>
          );
        })}
      </div>

      {/* LCD-style telemetry footer */}
      <footer className="mx-3 mb-3 h-10 px-3.5 nb-well rounded-[12px] flex items-center justify-between font-mono text-[11.5px] font-bold tabular-nums shrink-0">
        <span className="inline-flex items-center gap-1.5 nb-ink-muted truncate">
          <RotateCw className="w-3.5 h-3.5" />
          {soonestRefresh ? `${soonestRefresh.label.toUpperCase()} ${formatDurationCompact(soonestRefresh.secs)}` : 'ALL FULL'}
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
