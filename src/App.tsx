import { useEffect, useRef, useState } from 'react';
import { Rocker, SKINS, ToastCapsule } from './components/NotBoringPrimitives';
import { TokenPulseLogo } from './components/ProviderIcon';
import { displayPercent } from './lib/pacing';
import { playSkinPop, playSwitchDetent, playSyncChime, setSoundEnabled } from './lib/sounds';
import {
  getAppState,
  isTauriRuntime,
  openDashboardWindow,
  refreshAllProviders,
  refreshProvider,
  resetWidgetPosition,
  saveSettings,
  setPopoverPinned,
  subscribeDashboardNavigation,
  subscribeUsageUpdates,
  subscribeWidgetEdge,
  widgetEdgePeek,
} from './lib/tauri';
import type { AppSettings, AppStatePayload, ProviderId, ProviderQuotaSnapshot, SkinId, WidgetMode } from './types/models';
import { DashboardView, type DashboardTab } from './views/DashboardView';
import { PopoverView } from './views/PopoverView';
import { WidgetView } from './views/WidgetView';

type WindowMode = 'popover' | 'dashboard' | 'widget';

const PROVIDER_CODE: Record<ProviderQuotaSnapshot['providerId'], string> = {
  antigravity: 'AG',
  claude: 'CL',
  chatgpt: 'GPT',
};

/** Lowest remaining % per provider, e.g. "AG 56% · CL 24% · GPT --". */
function summarizeLowest(providers: ProviderQuotaSnapshot[]): string {
  return providers
    .map((p) => {
      const values = p.groups.flatMap((g) =>
        [g.fiveHourWindow, g.weeklyWindow].flatMap((w) => (w ? [w.remainingPercent] : []))
      );
      const pct = values.length ? `${displayPercent(Math.min(...values))}%` : '--';
      return `${PROVIDER_CODE[p.providerId]} ${pct}`;
    })
    .join(' · ');
}
type PreviewStageMode = 'popover' | 'desktop' | 'deck' | 'capsule' | 'dashboard';

function resolveInitialMode(): WindowMode {
  if (typeof window !== 'undefined') {
    if (window.location.hash.includes('dashboard')) return 'dashboard';
    if (window.location.hash.includes('widget')) return 'widget';
    if (window.location.hash.includes('popover')) return 'popover';
  }
  return 'popover';
}

export function App() {
  const tauri = isTauriRuntime();
  const [mode, setMode] = useState<WindowMode>(resolveInitialMode);
  const [previewStage, setPreviewStage] = useState<PreviewStageMode>('desktop');
  const [dashboardTab, setDashboardTab] = useState<DashboardTab>('overview');
  const [previewTrayOpen, setPreviewTrayOpen] = useState(true);
  const [state, setState] = useState<AppStatePayload | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [popKey, setPopKey] = useState(0);
  const [toast, setToast] = useState<{ title: string; subtitle?: string } | null>(null);
  // Docked Desktop HUD is tucked into the right screen edge (widget window only)
  const [edgeHidden, setEdgeHidden] = useState(false);
  const toastTimer = useRef<number | null>(null);

  const showToast = (title: string, subtitle?: string) => {
    setToast({ title, subtitle });
    if (toastTimer.current) window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 2400);
  };

  useEffect(() => {
    let mounted = true;
    let unlisten: (() => void) | undefined;

    void (async () => {
      if (tauri) {
        try {
          const { getCurrentWindow } = await import('@tauri-apps/api/window');
          const label = getCurrentWindow().label;
          if (mounted && (label === 'popover' || label === 'dashboard' || label === 'widget')) {
            setMode(label);
          }
        } catch {
          // fallback to hash route
        }
      }

      const initial = await getAppState();
      if (mounted) {
        const validSkins: SkinId[] = ['graphite', 'chroma', 'tokyo', 'stone'];
        const safeSkin: SkinId = validSkins.includes(initial.settings.skin)
          ? initial.settings.skin
          : 'graphite';
        const rawWidgetMode = String(initial.settings.widgetMode ?? 'desktop');
        const safeWidgetMode: WidgetMode =
          rawWidgetMode === 'pill'
            ? 'deck'
            : rawWidgetMode === 'off' ||
                rawWidgetMode === 'desktop' ||
                rawWidgetMode === 'deck' ||
                rawWidgetMode === 'capsule'
              ? rawWidgetMode
              : 'desktop';
        const normalized: AppStatePayload = {
          ...initial,
          settings: {
            ...initial.settings,
            skin: safeSkin,
            soundEnabled: Boolean(initial.settings.soundEnabled),
            widgetMode: safeWidgetMode,
            widgetOpacity:
              typeof initial.settings.widgetOpacity === 'number'
                ? Math.max(30, Math.min(100, initial.settings.widgetOpacity))
                : 78,
            widgetLocked: Boolean(initial.settings.widgetLocked),
            widgetClickThrough: Boolean(initial.settings.widgetClickThrough),
            widgetEdgeAutohide: initial.settings.widgetEdgeAutohide !== false,
          },
        };
        setState(normalized);
      }

      const unlistenUsage = await subscribeUsageUpdates((payload) => {
        if (mounted) setState(payload);
      });
      const unlistenNav = await subscribeDashboardNavigation((tab) => {
        if (mounted && (tab === 'overview' || tab === 'history' || tab === 'connections')) {
          setDashboardTab(tab);
        }
      });
      const unlistenEdge = await subscribeWidgetEdge((hidden) => {
        if (mounted) setEdgeHidden(hidden);
      });
      unlisten = () => {
        unlistenUsage();
        unlistenNav();
        unlistenEdge();
      };
      // The effect may have been cleaned up while we were awaiting; release listeners now.
      if (!mounted) unlisten();
    })();

    const tick = setInterval(() => setNowMs(Date.now()), 30_000);
    return () => {
      mounted = false;
      clearInterval(tick);
      if (toastTimer.current) window.clearTimeout(toastTimer.current);
      unlisten?.();
    };
  }, [tauri]);

  // Apply active skin attribute & sound toggle globally
  useEffect(() => {
    if (!state) return;
    document.documentElement.setAttribute('data-skin', state.settings.skin ?? 'graphite');
    setSoundEnabled(Boolean(state.settings.soundEnabled));
  }, [state?.settings.skin, state?.settings.soundEnabled]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const updated = await refreshAllProviders();
      setState(updated);
      setNowMs(Date.now());
      setPopKey((k) => k + 1);
      playSyncChime();
      const connectedCount = updated.providers.filter((p) => p.status === 'connected').length;
      const total = updated.providers.length;
      if (connectedCount === total) {
        showToast('All Connected', `${connectedCount}/${total} subscriptions synced`);
      } else {
        showToast(
          `Synced ${connectedCount}/${total}`,
          `${total - connectedCount} need login or attention`
        );
      }
    } catch (err) {
      showToast('Sync Failed', err instanceof Error ? err.message : 'Check Connections tab');
    } finally {
      setTimeout(() => setRefreshing(false), 380);
    }
  };

  const handleTestProvider = async (providerId: ProviderId) => {
    setRefreshing(true);
    try {
      const updated = await refreshProvider(providerId);
      setState(updated);
      setNowMs(Date.now());
      const p = updated.providers.find((x) => x.providerId === providerId);
      if (p?.status === 'connected') {
        playSyncChime();
        showToast(`${p.displayName} Connected`, p.sourceLabel);
      } else {
        showToast(`${p?.displayName ?? providerId} Not Connected`, p?.lastError ?? 'Check Sources');
      }
    } catch (err) {
      showToast('Test Failed', err instanceof Error ? err.message : 'Check Sources');
    } finally {
      setTimeout(() => setRefreshing(false), 380);
    }
  };

  const handleTogglePin = async () => {
    if (!state) return;
    const pinned = await setPopoverPinned(!state.popoverPinned);
    setState({ ...state, popoverPinned: pinned });
    showToast(pinned ? 'Popover Pinned' : 'Popover Unpinned');
  };

  const handleSaveSettings = async (settings: AppSettings) => {
    try {
      const saved = await saveSettings(settings);
      setState((prev) => (prev ? { ...prev, settings: saved } : prev));
    } catch (err) {
      showToast('Setting Not Saved', err instanceof Error ? err.message : String(err));
    }
  };

  const handleSelectSkin = (skin: SkinId) => {
    if (!state || state.settings.skin === skin) return;
    const meta = SKINS.find((s) => s.id === skin);
    void handleSaveSettings({ ...state.settings, skin });
    playSkinPop();
    showToast('Skin Applied', meta ? `${meta.sku} · ${meta.name}` : skin);
  };

  const handleCycleSkin = () => {
    if (!state) return;
    const idx = SKINS.findIndex((s) => s.id === state.settings.skin);
    const next = SKINS[(idx + 1) % SKINS.length];
    handleSelectSkin(next.id);
  };

  const handleToggleSound = () => {
    if (!state) return;
    const next = !state.settings.soundEnabled;
    setSoundEnabled(next);
    if (next) playSwitchDetent(true);
    void handleSaveSettings({ ...state.settings, soundEnabled: next });
    showToast(next ? 'Tactile Sounds On' : 'Tactile Sounds Muted');
  };

  const handleOpenDashboard = (tab: DashboardTab = 'overview') => {
    setDashboardTab(tab);
    if (tauri) {
      void openDashboardWindow(tab);
    } else {
      setMode('dashboard');
      setPreviewStage('dashboard');
    }
  };

  const handleSetWidgetMode = (nextMode: WidgetMode) => {
    if (!state) return;
    void handleSaveSettings({
      ...state.settings,
      widgetMode: nextMode,
      widgetClickThrough: false,
    });
    if (!tauri && (nextMode === 'desktop' || nextMode === 'deck' || nextMode === 'capsule')) {
      setPreviewStage(nextMode);
    }
  };

  const handleResetWidgetPosition = async () => {
    try {
      const settings = await resetWidgetPosition();
      setState((prev) => (prev ? { ...prev, settings } : prev));
      showToast('Widget Position Reset', 'Undocked and moved back to its default spot');
    } catch (err) {
      showToast('Reset Failed', err instanceof Error ? err.message : String(err));
    }
  };

  const handleToggleWidgetLock = () => {
    if (!state) return;
    const nextLocked = !state.settings.widgetLocked;
    void handleSaveSettings({ ...state.settings, widgetLocked: nextLocked });
    showToast(
      nextLocked ? 'Position Locked' : 'Position Unlocked',
      nextLocked ? 'Dragging disabled — click lock icon to unlock' : 'Drag header to reposition'
    );
  };

  if (!state) {
    return <div className="w-full h-full bg-transparent" />;
  }

  if (tauri) {
    return (
      <div className="w-full h-full relative">
        {toast && mode !== 'widget' && <ToastCapsule title={toast.title} subtitle={toast.subtitle} />}
        {mode === 'widget' ? (
          <WidgetView
            state={state}
            refreshing={refreshing}
            nowMs={nowMs}
            onRefresh={() => void handleRefresh()}
            onSetWidgetMode={handleSetWidgetMode}
            onToggleLock={handleToggleWidgetLock}
            onOpenDashboard={(tab) => handleOpenDashboard(tab ?? 'overview')}
            edgeDocked={
              state.settings.widgetMode === 'desktop' &&
              Boolean(state.settings.widgetDocked) &&
              state.settings.widgetEdgeAutohide
            }
            edgeHidden={edgeHidden}
            onEdgePeek={(reveal) => void widgetEdgePeek(reveal)}
          />
        ) : mode === 'popover' ? (
          <PopoverView
            state={state}
            refreshing={refreshing}
            nowMs={nowMs}
            popKey={popKey}
            onRefresh={() => void handleRefresh()}
            onTogglePin={() => void handleTogglePin()}
            onToggleSound={handleToggleSound}
            onCycleSkin={handleCycleSkin}
            onOpenDashboard={(tab) => handleOpenDashboard(tab ?? 'overview')}
          />
        ) : (
          <DashboardView
            state={state}
            activeTab={dashboardTab}
            onTabChange={setDashboardTab}
            refreshing={refreshing}
            nowMs={nowMs}
            popKey={popKey}
            onRefresh={() => void handleRefresh()}
            onTestProvider={(id) => void handleTestProvider(id)}
            onSelectSkin={handleSelectSkin}
            onCycleSkin={handleCycleSkin}
            onToggleSound={handleToggleSound}
            onSaveSettings={handleSaveSettings}
            onResetWidgetPosition={() => void handleResetWidgetPosition()}
          />
        )}
      </div>
    );
  }

  // Interactive Browser Preview Studio
  return (
    <div className="w-full h-full nb-preview-wallpaper relative flex flex-col overflow-hidden">
      {toast && <ToastCapsule title={toast.title} subtitle={toast.subtitle} offsetTop />}

      {/* Floating Preview Switcher + Quick Skin Dots */}
      <div className="absolute top-4 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2.5">
        <Rocker
          options={[
            { value: 'desktop', label: 'HUD' },
            { value: 'deck', label: 'Deck' },
            { value: 'capsule', label: 'Capsule' },
            { value: 'popover', label: 'Popover' },
            { value: 'dashboard', label: 'Dashboard' },
          ]}
          value={previewStage}
          onChange={(next) => {
            setPreviewStage(next);
            if (next === 'popover') setPreviewTrayOpen(true);
          }}
        />
        <div className="nb-well rounded-full px-2 py-1.5 flex items-center gap-1.5">
          {SKINS.map((s) => (
            <button
              key={s.id}
              type="button"
              title={`${s.name} (${s.sku})`}
              onClick={() => handleSelectSkin(s.id)}
              className="w-4 h-4 rounded-full cursor-pointer transition-transform hover:scale-110"
              style={{
                background: s.swatchBg,
                border:
                  state.settings.skin === s.id
                    ? '2px solid var(--nb-vermilion)'
                    : '1px solid rgba(255,255,255,0.25)',
              }}
            />
          ))}
        </div>
      </div>

      {/* Stage */}
      <div className="flex-1 relative flex items-center justify-center p-6 pt-16 pb-16">
        {previewStage === 'dashboard' ? (
          <div className="w-full max-w-[980px] h-[680px] max-h-[calc(100vh-116px)]">
            <DashboardView
              state={state}
              activeTab={dashboardTab}
              onTabChange={setDashboardTab}
              refreshing={refreshing}
              nowMs={nowMs}
              popKey={popKey}
              onRefresh={() => void handleRefresh()}
              onTestProvider={(id) => void handleTestProvider(id)}
              onSelectSkin={handleSelectSkin}
              onCycleSkin={handleCycleSkin}
              onToggleSound={handleToggleSound}
              onSaveSettings={handleSaveSettings}
              onResetWidgetPosition={() => void handleResetWidgetPosition()}
            />
          </div>
        ) : (
          <div className="w-full h-full relative">
            <div className="max-w-sm pt-12 pl-6 space-y-2.5 pointer-events-none">
              <div
                className={`font-mono text-[11px] font-bold uppercase tracking-widest ${
                  state.settings.skin === 'chroma' ? 'text-zinc-500' : 'text-zinc-400'
                }`}
              >
                !Boring Tactile Edition · Sample Data
              </div>
              <h2
                className={`font-display text-[44px] font-extrabold leading-none tracking-tight ${
                  state.settings.skin === 'chroma' ? 'text-zinc-900' : 'text-white'
                }`}
              >
                <span className="text-[#FF542E]">!</span>TOKENPULSE
              </h2>
              <p
                className={`text-[13.5px] leading-relaxed ${
                  state.settings.skin === 'chroma' ? 'text-zinc-600' : 'text-zinc-300/80'
                }`}
              >
                Try swapping skins, switching between the Desktop HUD, Dual-Bar Deck and Micro
                Capsule widgets, or opening the full Dashboard.
              </p>
            </div>

            {previewStage === 'desktop' && (
              <div className="absolute right-6 top-6 w-[364px] h-[444px]">
                <WidgetView
                  state={state}
                  modeOverride="desktop"
                  refreshing={refreshing}
                  nowMs={nowMs}
                  onRefresh={() => void handleRefresh()}
                  onSetWidgetMode={handleSetWidgetMode}
                  onToggleLock={handleToggleWidgetLock}
                  onOpenDashboard={(tab) => handleOpenDashboard(tab ?? 'overview')}
                />
              </div>
            )}

            {previewStage === 'deck' && (
              <div className="absolute right-6 bottom-6 w-[436px] h-[50px]">
                <WidgetView
                  state={state}
                  modeOverride="deck"
                  refreshing={refreshing}
                  nowMs={nowMs}
                  onRefresh={() => void handleRefresh()}
                  onSetWidgetMode={handleSetWidgetMode}
                  onToggleLock={handleToggleWidgetLock}
                  onOpenDashboard={(tab) => handleOpenDashboard(tab ?? 'overview')}
                />
              </div>
            )}

            {previewStage === 'capsule' && (
              <div className="absolute right-6 bottom-6 w-[290px] h-[38px]">
                <WidgetView
                  state={state}
                  modeOverride="capsule"
                  refreshing={refreshing}
                  nowMs={nowMs}
                  onRefresh={() => void handleRefresh()}
                  onSetWidgetMode={handleSetWidgetMode}
                  onToggleLock={handleToggleWidgetLock}
                  onOpenDashboard={(tab) => handleOpenDashboard(tab ?? 'overview')}
                />
              </div>
            )}

            {previewStage === 'popover' && previewTrayOpen && (
              <div className="absolute right-4 bottom-2 w-[400px] h-[600px] max-h-full">
                <PopoverView
                  state={state}
                  refreshing={refreshing}
                  nowMs={nowMs}
                  popKey={popKey}
                  onRefresh={() => void handleRefresh()}
                  onTogglePin={() => void handleTogglePin()}
                  onToggleSound={handleToggleSound}
                  onCycleSkin={handleCycleSkin}
                  onOpenDashboard={(tab) => handleOpenDashboard(tab ?? 'overview')}
                />
              </div>
            )}
          </div>
        )}
      </div>

      {/* Simulated Windows 11 Taskbar */}
      <div className="h-11 px-4 bg-[#121215]/90 backdrop-blur-2xl border-t border-white/[0.08] flex items-center justify-between shrink-0 text-zinc-300">
        <div className="font-mono text-[11px] text-zinc-400">
          PREVIEW · SAMPLE DATA · LIVE SYNC RUNS IN WINDOWS TAURI APP
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              if (previewStage !== 'popover') {
                setPreviewStage('popover');
                setPreviewTrayOpen(true);
              } else {
                setPreviewTrayOpen((v) => !v);
              }
            }}
            title={`!TokenPulse — ${summarizeLowest(state.providers)}`}
            className={`h-8 px-2.5 rounded-[8px] inline-flex items-center gap-2 transition-colors cursor-pointer ${
              previewStage === 'popover' && previewTrayOpen
                ? 'bg-white/[0.14] text-white'
                : 'hover:bg-white/[0.08] text-zinc-300'
            }`}
          >
            <TokenPulseLogo className="w-4 h-4" />
            <span className="font-mono text-[11px] font-bold tabular-nums hidden sm:inline">
              {summarizeLowest(state.providers)}
            </span>
          </button>
          <div className="text-right text-[11px] text-zinc-300 leading-tight tabular-nums pl-2 border-l border-white/[0.08]">
            <div>
              {new Date(nowMs).toLocaleTimeString(undefined, {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </div>
            <div className="text-[10px] text-zinc-500">
              {new Date(nowMs).toLocaleDateString()}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
