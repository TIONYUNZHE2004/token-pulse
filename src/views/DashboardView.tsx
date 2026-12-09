import {
  Activity,
  AlertTriangle,
  CalendarClock,
  Check,
  Copy,
  CreditCard,
  ExternalLink,
  Eye,
  EyeOff,
  Info,
  LayoutGrid,
  Minus,
  Palette,
  Plug,
  Plus,
  RefreshCw,
  Square,
  Terminal,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Interactive3DStage,
  Keycap,
  Rocker,
  SKINS,
  SkinCubeCard,
  TactileSwitch,
} from '../components/NotBoringPrimitives';
import { PROVIDER_META, ProviderIcon, Wordmark } from '../components/ProviderIcon';
import { QuotaTile } from '../components/QuotaDial';
import { RenewalBadge } from '../components/RenewalBadge';
import { SubscriptionDrawer } from '../components/SubscriptionDrawer';
import { UsageCadenceCalendar } from '../components/UsageCadenceCalendar';
import { computeSecondsRemaining, formatDurationCompact, formatRelativeAge } from '../lib/pacing';
import { computeSubscriptionState, formatShortCalendarDate } from '../lib/subscriptions';
import { getSanitizedDiagnostics, isTauriRuntime, openExternalUrl } from '../lib/tauri';
import type {
  AppSettings,
  AppStatePayload,
  ComputedSubscriptionState,
  ProviderId,
  SkinId,
  SubscriptionRecord,
} from '../types/models';

export type DashboardTab = 'overview' | 'subscriptions' | 'history' | 'connections';

interface DashboardViewProps {
  state: AppStatePayload;
  activeTab: DashboardTab;
  onTabChange: (tab: DashboardTab) => void;
  refreshing: boolean;
  nowMs: number;
  popKey: number;
  onRefresh: () => void;
  onSelectSkin: (skin: SkinId) => void;
  onCycleSkin: () => void;
  onToggleSound: () => void;
  onSaveSubscription: (record: SubscriptionRecord) => Promise<void>;
  onDeleteSubscription: (id: string) => Promise<void>;
  onMarkRenewed: (id: string) => Promise<void>;
  onSaveSettings: (settings: AppSettings) => Promise<void>;
}

export function DashboardView({
  state,
  activeTab,
  onTabChange,
  refreshing,
  nowMs,
  popKey,
  onRefresh,
  onSelectSkin,
  onCycleSkin,
  onToggleSound,
  onSaveSubscription,
  onDeleteSubscription,
  onMarkRenewed,
  onSaveSettings,
}: DashboardViewProps) {
  const [editingSub, setEditingSub] = useState<SubscriptionRecord | null>(null);
  const [isAddingSub, setIsAddingSub] = useState(false);
  const [historyRange, setHistoryRange] = useState<'24h' | '7d' | '30d'>('7d');
  const [historyFilter, setHistoryFilter] = useState<'all' | ProviderId>('all');
  const [maskEmails, setMaskEmails] = useState(false);
  const [copiedDiag, setCopiedDiag] = useState(false);
  const mainRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (mainRef.current) mainRef.current.scrollTop = 0;
  }, [activeTab]);

  const activeSkinMeta = SKINS.find((s) => s.id === state.settings.skin) ?? SKINS[0];

  const computedSubs = useMemo(
    () => state.subscriptions.map((rec) => computeSubscriptionState(rec, new Date(nowMs))),
    [state.subscriptions, nowMs]
  );

  const activeComputedSubs = useMemo(
    () => computedSubs.filter((c) => c.record.status === 'active'),
    [computedSubs]
  );

  const subsByProvider = useMemo(() => {
    const map = new Map<ProviderId, ComputedSubscriptionState>();
    for (const c of activeComputedSubs) {
      const existing = map.get(c.record.providerId);
      if (
        !existing ||
        (c.daysRemaining !== null &&
          (existing.daysRemaining === null || c.daysRemaining < existing.daysRemaining))
      ) {
        map.set(c.record.providerId, c);
      }
    }
    return map;
  }, [activeComputedSubs]);

  const urgentSubs = useMemo(
    () =>
      activeComputedSubs.filter(
        (c) =>
          c.urgency === 'urgent' ||
          c.urgency === 'due_today' ||
          c.urgency === 'upcoming' ||
          c.urgency === 'expired'
      ),
    [activeComputedSubs]
  );

  const lowestRemaining = useMemo(() => {
    let lowest: { provider: string; label: string; remaining: number } | null = null;
    for (const p of state.providers) {
      for (const g of p.groups) {
        for (const w of [g.fiveHourWindow, g.weeklyWindow]) {
          if (!w) continue;
          if (!lowest || w.remainingPercent < lowest.remaining) {
            lowest = {
              provider: p.displayName,
              label: w.windowSeconds <= 86_400 ? '5-Hour' : 'Weekly',
              remaining: Math.round(w.remainingPercent),
            };
          }
        }
      }
    }
    return lowest;
  }, [state.providers]);

  const soonestRefresh = useMemo(() => {
    let best: { label: string; secs: number } | null = null;
    for (const p of state.providers) {
      for (const g of p.groups) {
        for (const w of [g.fiveHourWindow, g.weeklyWindow]) {
          if (!w || Math.round(w.remainingPercent) >= 100) continue;
          const secs = computeSecondsRemaining(w, nowMs);
          if (secs !== null && (!best || secs < best.secs)) {
            const winName = w.windowSeconds <= 86_400 ? '5-Hour' : 'Weekly';
            best = { label: `${p.displayName} · ${winName}`, secs };
          }
        }
      }
    }
    return best;
  }, [state.providers, nowMs]);

  const nextRenewal = useMemo(() => {
    const sorted = [...activeComputedSubs]
      .filter((c) => c.daysRemaining !== null)
      .sort((a, b) => (a.daysRemaining ?? 9999) - (b.daysRemaining ?? 9999));
    return sorted[0] ?? null;
  }, [activeComputedSubs]);

  const hasConnectionIssue = state.providers.some(
    (p) => p.status === 'auth_expired' || p.status === 'not_configured' || p.status === 'error'
  );

  const chartData = useMemo(() => {
    const cutoffMs =
      historyRange === '24h'
        ? nowMs - 24 * 3600 * 1000
        : historyRange === '7d'
          ? nowMs - 7 * 86400 * 1000
          : nowMs - 30 * 86400 * 1000;

    const bucketMap = new Map<
      string,
      { label: string; ts: number; antigravity?: number; claude?: number; chatgpt?: number }
    >();

    for (const pt of state.history) {
      const ts = Date.parse(pt.timestamp);
      if (Number.isNaN(ts) || ts < cutoffMs) continue;
      const dt = new Date(ts);
      const key =
        historyRange === '24h'
          ? `${dt.getFullYear()}-${dt.getMonth()}-${dt.getDate()}-${dt.getHours()}`
          : `${dt.getFullYear()}-${dt.getMonth()}-${dt.getDate()}`;
      const label =
        historyRange === '24h'
          ? dt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })
          : dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
      const row = bucketMap.get(key) ?? { label, ts };
      const val = pt.fiveHourRemaining ?? pt.weeklyRemaining;
      if (typeof val === 'number') {
        row[pt.providerId] = Math.round(val);
      }
      bucketMap.set(key, row);
    }

    return Array.from(bucketMap.values()).sort((a, b) => a.ts - b.ts);
  }, [state.history, historyRange, nowMs]);

  const handleCopyDiagnostics = async () => {
    const json = await getSanitizedDiagnostics();
    await navigator.clipboard.writeText(json);
    setCopiedDiag(true);
    setTimeout(() => setCopiedDiag(false), 2000);
  };

  const handleWindowAction = async (action: 'minimize' | 'maximize' | 'close') => {
    if (!isTauriRuntime()) return;
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    const win = getCurrentWindow();
    if (action === 'minimize') await win.minimize();
    if (action === 'maximize') await win.toggleMaximize();
    if (action === 'close') await win.close();
  };

  const openNewSubscriptionDrawer = () => {
    const nowIso = new Date().toISOString();
    setIsAddingSub(true);
    setEditingSub({
      id: `sub-${Date.now()}`,
      providerId: 'claude',
      planName: 'New Subscription',
      accountLabel: null,
      status: 'active',
      billingCycle: 'monthly',
      customCycleDays: null,
      lifecycleMode: 'auto_renew',
      autoRollover: true,
      startDate: null,
      nextRenewalDate: null,
      planExpiryDate: null,
      alerts: {
        enabled: true,
        alertDaysBefore: 7,
        desktopNotification: true,
        lastNotifiedAt: null,
      },
      manageUrl: null,
      notes: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    });
  };

  const navOptions: { value: DashboardTab; label: React.ReactNode; badge?: string | null }[] = [
    {
      value: 'overview',
      label: (
        <span className="inline-flex items-center gap-2.5">
          <LayoutGrid className="w-4 h-4 shrink-0" />
          Overview
        </span>
      ),
    },
    {
      value: 'subscriptions',
      label: (
        <span className="inline-flex items-center gap-2.5">
          <CreditCard className="w-4 h-4 shrink-0" />
          Renewals
        </span>
      ),
      badge: urgentSubs.some((u) => u.urgency === 'expired')
        ? 'var(--nb-vermilion)'
        : urgentSubs.length > 0
          ? 'var(--nb-ring-warn)'
          : null,
    },
    {
      value: 'history',
      label: (
        <span className="inline-flex items-center gap-2.5">
          <Activity className="w-4 h-4 shrink-0" />
          History
        </span>
      ),
    },
    {
      value: 'connections',
      label: (
        <span className="inline-flex items-center gap-2.5">
          <Plug className="w-4 h-4 shrink-0" />
          Skins &amp; Sources
        </span>
      ),
      badge: hasConnectionIssue ? 'var(--nb-ring-warn)' : null,
    },
  ];

  const dotAccent =
    historyFilter === 'all' ? 'var(--nb-accent)' : PROVIDER_META[historyFilter].accent;

  return (
    <div className="w-full h-full rounded-[22px] nb-chassis nb-grain flex flex-col overflow-hidden select-none">
      {/* Tactile Titlebar */}
      <div
        data-tauri-drag-region
        className="h-14 px-5 flex items-center justify-between shrink-0"
        style={{ borderBottom: '1px solid var(--nb-stroke-divider)' }}
      >
        <div className="flex items-center gap-3 pointer-events-none">
          <Wordmark size={22} />
          <span className="nb-well px-2 py-0.5 rounded-[7px] font-mono text-[10.5px] font-bold nb-ink-subtle">
            {activeSkinMeta.sku}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <Keycap
            title={state.settings.soundEnabled ? 'Mute tactile sounds' : 'Enable tactile sounds'}
            onClick={onToggleSound}
            led={state.settings.soundEnabled ? 'var(--nb-ring-healthy)' : null}
          >
            {state.settings.soundEnabled ? (
              <Volume2 className="w-4 h-4" />
            ) : (
              <VolumeX className="w-4 h-4" />
            )}
          </Keycap>
          <Keycap title={`Switch skin (${activeSkinMeta.name})`} onClick={onCycleSkin}>
            <Palette className="w-4 h-4" />
          </Keycap>
          <Keycap wide accent title="Sync quotas" onClick={onRefresh} disabled={refreshing}>
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            {refreshing ? 'Syncing' : 'Sync'}
          </Keycap>

          {isTauriRuntime() && (
            <div
              className="flex items-center gap-1.5 ml-2 pl-3"
              style={{ borderLeft: '1px solid var(--nb-stroke-divider)' }}
            >
              <Keycap title="Minimize" onClick={() => void handleWindowAction('minimize')}>
                <Minus className="w-3.5 h-3.5" />
              </Keycap>
              <Keycap title="Maximize" onClick={() => void handleWindowAction('maximize')}>
                <Square className="w-3 h-3" />
              </Keycap>
              <Keycap title="Hide to tray" onClick={() => void handleWindowAction('close')}>
                <X className="w-3.5 h-3.5" />
              </Keycap>
            </div>
          )}
        </div>
      </div>

      {/* Main Layout */}
      <div className="flex-1 flex min-h-0">
        {/* Left Navigation Rail */}
        <aside
          className="w-[196px] p-3 flex flex-col justify-between shrink-0"
          style={{ borderRight: '1px solid var(--nb-stroke-divider)' }}
        >
          <Rocker vertical options={navOptions} value={activeTab} onChange={onTabChange} />

          <div className="nb-well rounded-[12px] p-3 space-y-1">
            <div className="flex items-center justify-between font-mono text-[10.5px] font-bold nb-ink-subtle">
              <span>{activeSkinMeta.name.toUpperCase()}</span>
              <span>{activeSkinMeta.sku}</span>
            </div>
            <div className="font-mono text-[11px] nb-ink-muted tabular-nums">
              Synced {formatRelativeAge(state.lastUpdatedAt, nowMs)}
            </div>
          </div>
        </aside>

        {/* Container-Query Driven Content Panel */}
        <main ref={mainRef} className="@container flex-1 overflow-y-auto p-5 sm:p-6 space-y-5">
          {state.isSampleData && (
            <div className="nb-well rounded-[14px] px-4 py-2.5 flex items-start gap-2.5 text-[12.5px] nb-ink-muted leading-snug">
              <Info className="w-4 h-4 shrink-0 mt-0.5" style={{ color: 'var(--nb-accent)' }} />
              <span>
                <strong className="nb-ink">Browser Demo Mode (Sample Percentages)</strong> — Browsers
                cannot access local CLI/Antigravity credentials. Launch the native desktop app (
                <code className="font-mono nb-ink">pnpm tauri dev</code> or Windows installer) to read
                your live remaining quotas automatically.
              </span>
            </div>
          )}

          {/* TAB 1: OVERVIEW */}
          {activeTab === 'overview' && (
            <>
              {/* 3 Responsive Big-Number Bento Tiles */}
              <div className="grid grid-cols-1 @[480px]:grid-cols-3 gap-3.5">
                <Interactive3DStage>
                  <div className="nb-module rounded-[18px] p-4 h-full">
                    <div className="nb-label">Lowest Remaining</div>
                    <div
                      className={`mt-2 text-[38px] @[620px]:text-[44px] tabular-nums whitespace-nowrap ${
                        lowestRemaining?.remaining === 0 ? 'nb-hero-digit-debossed' : 'nb-hero-digit'
                      }`}
                    >
                      {lowestRemaining ? `${lowestRemaining.remaining}%` : '--'}
                    </div>
                    <div className="mt-1.5 text-[12.5px] font-semibold nb-ink-muted leading-snug">
                      {lowestRemaining
                        ? `${lowestRemaining.provider} · ${lowestRemaining.label}`
                        : 'All clear'}
                    </div>
                  </div>
                </Interactive3DStage>

                <Interactive3DStage>
                  <div className="nb-module rounded-[18px] p-4 h-full">
                    <div className="nb-label">Next Refresh</div>
                    <div className="mt-2 text-[38px] @[620px]:text-[44px] nb-hero-digit tabular-nums whitespace-nowrap">
                      {soonestRefresh ? formatDurationCompact(soonestRefresh.secs) : 'FULL'}
                    </div>
                    <div className="mt-1.5 text-[12.5px] font-semibold nb-ink-muted leading-snug">
                      {soonestRefresh ? soonestRefresh.label : 'All limits at 100%'}
                    </div>
                  </div>
                </Interactive3DStage>

                <Interactive3DStage
                  onClick={() => onTabChange('subscriptions')}
                  className="cursor-pointer"
                >
                  <div className="nb-module rounded-[18px] p-4 h-full">
                    <div className="nb-label">Next Renewal</div>
                    <div
                      className="mt-2 text-[38px] @[620px]:text-[44px] nb-hero-digit tabular-nums whitespace-nowrap"
                      style={{
                        color:
                          nextRenewal?.urgency === 'urgent' || nextRenewal?.urgency === 'expired'
                            ? 'var(--nb-vermilion)'
                            : undefined,
                      }}
                    >
                      {nextRenewal?.daysRemaining !== null && nextRenewal?.daysRemaining !== undefined
                        ? `${nextRenewal.daysRemaining}D`
                        : '--'}
                    </div>
                    <div className="mt-1.5 text-[12.5px] font-semibold nb-ink-muted leading-snug">
                      {nextRenewal
                        ? `${nextRenewal.record.planName} · ${formatShortCalendarDate(nextRenewal.effectiveDate)}`
                        : 'Set renewal dates'}
                    </div>
                  </div>
                </Interactive3DStage>
              </div>

              {/* Subscription Modules */}
              <div className="space-y-5">
                {state.providers.map((provider, idx) => {
                  const subState = subsByProvider.get(provider.providerId);
                  const multi = provider.groups.length > 1;

                  return (
                    <section
                      key={`${provider.providerId}-${popKey}`}
                      className={`nb-module rounded-[20px] p-4 sm:p-5 space-y-4 ${popKey > 0 ? 'nb-pop' : 'nb-rise'}`}
                      style={{ animationDelay: `${idx * 55}ms` }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <ProviderIcon providerId={provider.providerId} size="md" />
                          <h2 className="text-[16.5px] font-extrabold tracking-tight nb-ink whitespace-nowrap">
                            {provider.displayName}
                          </h2>
                          <span className="nb-well px-2.5 py-0.5 rounded-[7px] font-mono text-[10.5px] font-bold uppercase nb-ink-muted whitespace-nowrap">
                            {provider.planBadge}
                          </span>
                        </div>

                        <RenewalBadge
                          computed={subState}
                          onClick={() => onTabChange('subscriptions')}
                        />
                      </div>

                      {provider.groups.length > 0 ? (
                        <div className="space-y-4">
                          {provider.groups.map((group) => (
                            <div key={group.id} className="space-y-2">
                              {multi && <div className="nb-label px-1">{group.title}</div>}
                              <div className="grid grid-cols-1 @[520px]:grid-cols-2 gap-3.5">
                                {group.weeklyWindow && (
                                  <QuotaTile
                                    window={group.weeklyWindow}
                                    variant="expanded"
                                    stale={provider.stale}
                                    nowMs={nowMs}
                                  />
                                )}
                                {group.fiveHourWindow && (
                                  <QuotaTile
                                    window={group.fiveHourWindow}
                                    variant="expanded"
                                    stale={provider.stale}
                                    nowMs={nowMs}
                                  />
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="nb-well rounded-[14px] p-4 text-[13.5px] nb-ink-muted">
                          {provider.lastError ?? 'No live subscription session detected yet.'}
                        </div>
                      )}
                    </section>
                  );
                })}
              </div>
            </>
          )}

          {/* TAB 2: RENEWALS & EXPIRY */}
          {activeTab === 'subscriptions' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="font-display text-[28px] font-extrabold tracking-tight nb-ink">
                  RENEWALS &amp; EXPIRY
                </h1>
                <Keycap wide accent title="Add Plan" onClick={openNewSubscriptionDrawer}>
                  <Plus className="w-3.5 h-3.5" />
                  Add Plan
                </Keycap>
              </div>

              <div className="grid grid-cols-1 @[480px]:grid-cols-3 gap-3.5">
                <div className="nb-module rounded-[18px] p-4">
                  <div className="nb-label">Active Plans</div>
                  <div className="mt-1.5 text-[40px] nb-hero-digit tabular-nums">
                    {activeComputedSubs.length}
                  </div>
                </div>
                <div className="nb-module rounded-[18px] p-4">
                  <div className="nb-label">Soonest Date</div>
                  <div className="mt-1.5 text-[40px] nb-hero-digit tabular-nums">
                    {nextRenewal?.daysRemaining !== null && nextRenewal?.daysRemaining !== undefined
                      ? `${nextRenewal.daysRemaining}D`
                      : '--'}
                  </div>
                </div>
                <div className="nb-module rounded-[18px] p-4">
                  <div className="nb-label">Alerts Due</div>
                  <div
                    className="mt-1.5 text-[40px] nb-hero-digit tabular-nums"
                    style={{ color: urgentSubs.length > 0 ? 'var(--nb-vermilion)' : undefined }}
                  >
                    {urgentSubs.length}
                  </div>
                </div>
              </div>

              {urgentSubs.length > 0 && (
                <div
                  className="nb-module rounded-[18px] p-4 flex flex-wrap items-center justify-between gap-3"
                  style={{ borderColor: 'var(--nb-vermilion)' }}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <AlertTriangle
                      className="w-5 h-5 shrink-0"
                      style={{ color: 'var(--nb-vermilion)' }}
                    />
                    <div className="text-[13.5px] font-semibold nb-ink leading-snug">
                      {urgentSubs[0].record.planName} {urgentSubs[0].shortLabel.toLowerCase()} ·{' '}
                      <span className="nb-ink-muted">
                        {formatShortCalendarDate(urgentSubs[0].effectiveDate)}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Keycap
                      wide
                      accent
                      title="Mark Renewed"
                      onClick={() => void onMarkRenewed(urgentSubs[0].record.id)}
                    >
                      Mark Renewed
                    </Keycap>
                    <Keycap
                      wide
                      title="Edit"
                      onClick={() => {
                        setIsAddingSub(false);
                        setEditingSub(urgentSubs[0].record);
                      }}
                    >
                      Edit
                    </Keycap>
                  </div>
                </div>
              )}

              {/* Zero-Overlap Responsive Subscription Ledger */}
              <div className="space-y-3">
                {computedSubs.map((item) => {
                  const rec = item.record;
                  return (
                    <div
                      key={rec.id}
                      className="nb-module rounded-[18px] p-4 space-y-3"
                    >
                      {/* Row 1: Identity + Countdown Badge */}
                      <div className="flex flex-wrap items-center justify-between gap-2.5">
                        <div className="flex items-center gap-3 min-w-0">
                          <ProviderIcon providerId={rec.providerId} size="md" />
                          <div className="min-w-0">
                            <div className="text-[15px] font-extrabold nb-ink leading-tight">
                              {rec.planName}
                            </div>
                            {rec.accountLabel && (
                              <div className="text-[12px] nb-ink-subtle mt-0.5">
                                {rec.accountLabel}
                              </div>
                            )}
                          </div>
                        </div>

                        <RenewalBadge
                          computed={item}
                          onClick={() => {
                            setIsAddingSub(false);
                            setEditingSub(rec);
                          }}
                        />
                      </div>

                      {/* Row 2: Dates + Action Controls (clean horizontal bar, wraps gracefully) */}
                      <div
                        className="pt-3 flex flex-wrap items-center justify-between gap-3"
                        style={{ borderTop: '1px solid var(--nb-stroke-divider)' }}
                      >
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] nb-ink-muted tabular-nums">
                          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                            <CalendarClock className="w-3.5 h-3.5 shrink-0" />
                            Renewal: <strong className="nb-ink">{formatShortCalendarDate(rec.nextRenewalDate)}</strong>
                          </span>
                          {rec.planExpiryDate && (
                            <span
                              className="whitespace-nowrap font-semibold"
                              style={{ color: 'var(--nb-ring-warn)' }}
                            >
                              Expiry: {formatShortCalendarDate(rec.planExpiryDate)}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2.5 shrink-0">
                          <div className="flex items-center gap-2 mr-1">
                            <span className="nb-label">Auto</span>
                            <TactileSwitch
                              checked={rec.autoRollover}
                              onChange={(v) => void onSaveSubscription({ ...rec, autoRollover: v })}
                              label="Auto-rollover"
                            />
                          </div>

                          {rec.manageUrl && (
                            <Keycap
                              title="Open subscription portal"
                              onClick={() => void openExternalUrl(rec.manageUrl!)}
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </Keycap>
                          )}
                          <Keycap
                            wide
                            title="Edit plan"
                            onClick={() => {
                              setIsAddingSub(false);
                              setEditingSub(rec);
                            }}
                          >
                            Edit
                          </Keycap>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {/* TAB 3: HISTORY (!Habits Area Sparkline + Calendar Dot Matrix with Mon-Sun & Months) */}
          {activeTab === 'history' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="font-display text-[28px] font-extrabold tracking-tight nb-ink">
                  QUOTA HISTORY
                </h1>
                <Rocker
                  options={[
                    { value: '24h', label: '24H' },
                    { value: '7d', label: '7D' },
                    { value: '30d', label: '30D' },
                  ]}
                  value={historyRange}
                  onChange={setHistoryRange}
                />
              </div>

              <div className="overflow-x-auto pb-1">
                <Rocker
                  options={[
                    { value: 'all', label: 'All' },
                    { value: 'antigravity', label: 'Google AI Pro' },
                    { value: 'claude', label: 'Claude' },
                    { value: 'chatgpt', label: 'ChatGPT' },
                  ]}
                  value={historyFilter}
                  onChange={setHistoryFilter}
                />
              </div>

              {/* Sparkline Well */}
              <div className="nb-module rounded-[20px] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="nb-label">5-Hour Remaining Trend (%)</span>
                  <div className="flex flex-wrap items-center gap-4 text-[12px] font-semibold nb-ink-muted">
                    {(historyFilter === 'all' || historyFilter === 'antigravity') && (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full bg-[#4D8BFF]" />
                        Google AI Pro
                      </span>
                    )}
                    {(historyFilter === 'all' || historyFilter === 'claude') && (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full bg-[#D97757]" />
                        Claude
                      </span>
                    )}
                    {(historyFilter === 'all' || historyFilter === 'chatgpt') && (
                      <span className="inline-flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-full bg-[#10A37F]" />
                        ChatGPT
                      </span>
                    )}
                  </div>
                </div>

                <div className="nb-well rounded-[14px] p-3 h-[240px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={chartData} margin={{ top: 8, right: 12, left: -18, bottom: 0 }}>
                      <defs>
                        <linearGradient id="nbAg" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#4D8BFF" stopOpacity={0.35} />
                          <stop offset="95%" stopColor="#4D8BFF" stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="nbCl" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#D97757" stopOpacity={0.35} />
                          <stop offset="95%" stopColor="#D97757" stopOpacity={0} />
                        </linearGradient>
                        <linearGradient id="nbGp" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor="#10A37F" stopOpacity={0.35} />
                          <stop offset="95%" stopColor="#10A37F" stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid stroke="var(--nb-stroke-divider)" vertical={false} />
                      <XAxis dataKey="label" stroke="var(--nb-ink-subtle)" fontSize={11} tickLine={false} axisLine={false} />
                      <YAxis domain={[0, 100]} stroke="var(--nb-ink-subtle)" fontSize={11} tickLine={false} axisLine={false} tickFormatter={(v) => `${v}%`} />
                      <Tooltip
                        contentStyle={{
                          background: 'var(--nb-surface)',
                          border: '1px solid var(--nb-stroke-outer)',
                          borderRadius: '12px',
                          color: 'var(--nb-ink)',
                          fontSize: '12px',
                          fontWeight: 700,
                        }}
                      />
                      {(historyFilter === 'all' || historyFilter === 'antigravity') && (
                        <Area type="monotone" dataKey="antigravity" name="Google AI Pro" stroke="#4D8BFF" strokeWidth={2.8} fill="url(#nbAg)" isAnimationActive={false} />
                      )}
                      {(historyFilter === 'all' || historyFilter === 'claude') && (
                        <Area type="monotone" dataKey="claude" name="Claude" stroke="#D97757" strokeWidth={2.8} fill="url(#nbCl)" isAnimationActive={false} />
                      )}
                      {(historyFilter === 'all' || historyFilter === 'chatgpt') && (
                        <Area type="monotone" dataKey="chatgpt" name="ChatGPT" stroke="#10A37F" strokeWidth={2.8} fill="url(#nbGp)" isAnimationActive={false} />
                      )}
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </div>

              {/* Real 12-Week Calendar with Mon-Sun & Month Headers */}
              <UsageCadenceCalendar
                history={state.history}
                filter={historyFilter}
                accentColor={dotAccent}
                isSampleData={state.isSampleData}
              />
            </>
          )}

          {/* TAB 4: SKINS & SOURCES */}
          {activeTab === 'connections' && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <h1 className="font-display text-[28px] font-extrabold tracking-tight nb-ink">
                  SKINS &amp; SOURCES
                </h1>
                <div className="flex items-center gap-2 shrink-0">
                  <Keycap wide title="Mask accounts" onClick={() => setMaskEmails((m) => !m)}>
                    {maskEmails ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                    {maskEmails ? 'Show' : 'Mask'}
                  </Keycap>
                  <Keycap wide title="Copy diagnostics" onClick={() => void handleCopyDiagnostics()}>
                    {copiedDiag ? (
                      <>
                        <Check className="w-3.5 h-3.5" style={{ color: 'var(--nb-ring-healthy)' }} />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        Diagnostics
                      </>
                    )}
                  </Keycap>
                </div>
              </div>

              {/* 3D Isometric Cube SKINS Carousel */}
              <div className="nb-module rounded-[20px] p-5 space-y-3.5">
                <div className="flex items-center justify-between">
                  <span className="nb-label">Hardware Skins</span>
                  <span className="font-mono text-[11px] font-bold nb-ink-subtle">
                    ACTIVE · {activeSkinMeta.sku}
                  </span>
                </div>
                <div className="grid grid-cols-2 @[520px]:grid-cols-4 gap-3">
                  {SKINS.map((skin) => (
                    <SkinCubeCard
                      key={skin.id}
                      skin={skin}
                      active={state.settings.skin === skin.id}
                      onSelect={() => onSelectSkin(skin.id)}
                    />
                  ))}
                </div>
              </div>

              {/* Desktop Widget & Floating Pill HUD */}
              <div className="nb-module rounded-[20px] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="nb-label">Desktop Widget &amp; Floating HUD</div>
                    <div className="text-[12px] nb-ink-muted mt-0.5">
                      Keep live quotas visible directly on your desktop without clicking the system tray.
                    </div>
                  </div>
                  <Keycap
                    wide
                    title="Reset widget position"
                    onClick={() =>
                      void onSaveSettings({
                        ...state.settings,
                        widgetX: null,
                        widgetY: null,
                        widgetLocked: false,
                        widgetClickThrough: false,
                      })
                    }
                  >
                    Reset Position
                  </Keycap>
                </div>

                <div className="grid grid-cols-1 @[560px]:grid-cols-2 gap-6 items-start">
                  <div className="space-y-3">
                    <div className="nb-label">Display Mode</div>
                    <Rocker
                      options={[
                        { value: 'off', label: 'Off' },
                        { value: 'desktop', label: 'Desktop HUD' },
                        { value: 'deck', label: 'Dual-Bar Deck' },
                        { value: 'capsule', label: 'Micro Capsule' },
                      ]}
                      value={state.settings.widgetMode ?? 'desktop'}
                      onChange={(v) =>
                        void onSaveSettings({
                          ...state.settings,
                          widgetMode: v as 'off' | 'desktop' | 'deck' | 'capsule',
                          widgetClickThrough: false,
                        })
                      }
                    />
                    <div className="text-[11.5px] nb-ink-subtle leading-snug">
                      {state.settings.widgetMode === 'deck'
                        ? 'Dual-Bar Deck floats on top showing both Weekly & 5-Hour bars simultaneously.'
                        : state.settings.widgetMode === 'capsule'
                          ? 'Micro Capsule tucks neatly in your corner (34px tall) with hover-reveal controls.'
                          : state.settings.widgetMode === 'desktop'
                            ? 'Desktop HUD stays behind your normal apps right on your wallpaper.'
                            : 'Widget is hidden; use the system tray icon or switch mode anytime.'}
                    </div>
                  </div>

                  <div className="space-y-3.5">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="nb-label">Glass Opacity</span>
                        <span className="font-mono text-[11.5px] font-bold nb-ink tabular-nums">
                          {state.settings.widgetOpacity ?? 78}%
                        </span>
                      </div>
                      <input
                        type="range"
                        min={30}
                        max={100}
                        step={2}
                        value={state.settings.widgetOpacity ?? 78}
                        onChange={(e) =>
                          void onSaveSettings({
                            ...state.settings,
                            widgetOpacity: Number(e.target.value),
                          })
                        }
                        className="w-full accent-[var(--nb-accent)] cursor-pointer"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-3 text-[13px] font-semibold nb-ink">
                      <div>
                        <div>Lock widget position</div>
                        <div className="text-[11px] font-normal nb-ink-subtle">
                          Prevents accidental dragging; all buttons stay clickable.
                        </div>
                      </div>
                      <TactileSwitch
                        checked={Boolean(state.settings.widgetLocked)}
                        onChange={(v) =>
                          void onSaveSettings({ ...state.settings, widgetLocked: v })
                        }
                        label="Lock widget position"
                      />
                    </div>

                    <div className="flex items-center justify-between gap-3 text-[13px] font-semibold nb-ink">
                      <div>
                        <div>Click-through ghost mode</div>
                        <div className="text-[11px] font-normal nb-ink-subtle">
                          Passes clicks to wallpaper. Toggle off here or via tray right-click menu.
                        </div>
                      </div>
                      <TactileSwitch
                        checked={Boolean(state.settings.widgetClickThrough)}
                        onChange={(v) =>
                          void onSaveSettings({ ...state.settings, widgetClickThrough: v })
                        }
                        label="Click-through ghost mode"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Tactile Controls & Alerts */}
              <div className="nb-module rounded-[20px] p-5 grid grid-cols-1 @[560px]:grid-cols-2 gap-6">
                <div className="space-y-3">
                  <div className="nb-label">Sync Interval</div>
                  <Rocker
                    options={[
                      { value: '60', label: '1M' },
                      { value: '180', label: '3M' },
                      { value: '300', label: '5M' },
                      { value: '600', label: '10M' },
                    ]}
                    value={String(state.settings.pollIntervalSeconds)}
                    onChange={(v) =>
                      void onSaveSettings({ ...state.settings, pollIntervalSeconds: Number(v) })
                    }
                  />
                </div>

                <div className="space-y-3">
                  <div className="nb-label">Tactile &amp; Alerts</div>
                  <div className="space-y-2.5 text-[13px] font-semibold nb-ink">
                    <div className="flex items-center justify-between gap-3">
                      <span>Tactile UI sounds</span>
                      <TactileSwitch
                        checked={state.settings.soundEnabled}
                        onChange={() => onToggleSound()}
                        label="Tactile UI sounds"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span>Launch at Windows login</span>
                      <TactileSwitch
                        checked={state.settings.launchAtLogin}
                        onChange={(v) => void onSaveSettings({ ...state.settings, launchAtLogin: v })}
                        label="Launch at Windows login"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span>Low quota toast (&lt;15%)</span>
                      <TactileSwitch
                        checked={state.settings.notifyLowQuota}
                        onChange={(v) => void onSaveSettings({ ...state.settings, notifyLowQuota: v })}
                        label="Low quota toast"
                      />
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <span>Renewal &amp; expiry reminders</span>
                      <TactileSwitch
                        checked={state.settings.notifyRenewals}
                        onChange={(v) => void onSaveSettings({ ...state.settings, notifyRenewals: v })}
                        label="Renewal reminders"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Local Windows & WSL2 Sources */}
              <div className="space-y-3">
                {state.providers.map((p) => (
                  <div key={p.providerId} className="nb-module rounded-[18px] p-4 space-y-3">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <ProviderIcon providerId={p.providerId} size="md" />
                        <div className="min-w-0">
                          <div className="text-[14.5px] font-extrabold nb-ink">{p.displayName}</div>
                          <div className="font-mono text-[11.5px] nb-ink-muted truncate">
                            {p.accountLabel
                              ? maskEmails
                                ? '••••••@••••'
                                : p.accountLabel
                              : 'Not detected'}
                          </div>
                        </div>
                      </div>
                      <Keycap wide title="Test source" onClick={onRefresh} disabled={refreshing}>
                        <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                        {refreshing ? 'Testing…' : 'Test'}
                      </Keycap>
                    </div>

                    {p.lastError && p.status !== 'connected' && (
                      <div
                        className="nb-well rounded-[12px] px-3.5 py-2.5 text-[12px] leading-snug"
                        style={{ color: 'var(--nb-ring-warn)' }}
                      >
                        {p.lastError}
                      </div>
                    )}

                    {p.discoveredSources.length > 0 ? (
                      <div className="space-y-2">
                        {p.discoveredSources.map((src) => (
                          <div
                            key={src.id}
                            className="nb-well rounded-[12px] px-3.5 py-2.5 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-2">
                                <Terminal className="w-3.5 h-3.5 nb-ink-muted shrink-0" />
                                <span className="text-[12.5px] font-bold nb-ink">{src.label}</span>
                                {src.active && (
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0"
                                    style={{
                                      background: 'var(--nb-ring-healthy)',
                                      boxShadow: '0 0 6px var(--nb-ring-healthy)',
                                    }}
                                  />
                                )}
                              </div>
                              <div className="font-mono text-[11px] nb-ink-subtle truncate mt-0.5">
                                {src.pathOrEndpoint}
                              </div>
                            </div>
                            {!src.active && (
                              <Keycap
                                wide
                                title="Use source"
                                onClick={async () => {
                                  await onSaveSettings({
                                    ...state.settings,
                                    selectedSources: {
                                      ...state.settings.selectedSources,
                                      [p.providerId]: src.id,
                                    },
                                  });
                                  onRefresh();
                                }}
                              >
                                Use
                              </Keycap>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="nb-well rounded-[12px] px-3.5 py-2.5 text-[12.5px] nb-ink-muted">
                        {p.lastError ?? 'No Windows or running WSL2 credentials discovered.'}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </main>
      </div>

      <SubscriptionDrawer
        record={editingSub}
        isNew={isAddingSub}
        onClose={() => setEditingSub(null)}
        onSave={onSaveSubscription}
        onDelete={onDeleteSubscription}
      />
    </div>
  );
}
