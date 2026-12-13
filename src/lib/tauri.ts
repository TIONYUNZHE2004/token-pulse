import type { AppSettings, AppStatePayload, ProviderId } from '../types/models';
import { createInitialMockState } from './mockData';

const MOCK_STORAGE_KEY = 'tokenpulse.preview.state.v4';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

function loadMockState(): AppStatePayload {
  try {
    const raw = localStorage.getItem(MOCK_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as AppStatePayload;
      const now = Date.now();
      // Keep preview sample reset timers fresh if a cached browser session sat open for hours
      const hasExpiredSample = parsed.providers.some((p) =>
        p.groups.some((g) =>
          [g.fiveHourWindow, g.weeklyWindow].some(
            (w) => w?.resetsAt && Date.parse(w.resetsAt) <= now
          )
        )
      );
      if (hasExpiredSample) {
        const fresh = createInitialMockState();
        const refreshed: AppStatePayload = {
          ...parsed,
          providers: fresh.providers,
          lastUpdatedAt: fresh.lastUpdatedAt,
        };
        saveMockState(refreshed);
        return refreshed;
      }
      return parsed;
    }
  } catch {
    // fallback to fresh seed
  }
  const initial = createInitialMockState();
  saveMockState(initial);
  return initial;
}

function saveMockState(state: AppStatePayload): void {
  try {
    localStorage.setItem(MOCK_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}

export async function getAppState(): Promise<AppStatePayload> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<AppStatePayload>('get_app_state');
  }
  return loadMockState();
}

export async function refreshAllProviders(): Promise<AppStatePayload> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<AppStatePayload>('refresh_all_providers');
  }
  const current = loadMockState();
  const nowIso = new Date().toISOString();
  const updated: AppStatePayload = {
    ...current,
    lastUpdatedAt: nowIso,
    providers: current.providers.map((p) => ({
      ...p,
      lastSyncedAt: nowIso,
    })),
  };
  saveMockState(updated);
  return updated;
}

/** Re-syncs a single provider (Sources tab "Test"); the others keep their current data. */
export async function refreshProvider(providerId: ProviderId): Promise<AppStatePayload> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<AppStatePayload>('refresh_provider', { providerId });
  }
  const current = loadMockState();
  const nowIso = new Date().toISOString();
  const updated: AppStatePayload = {
    ...current,
    lastUpdatedAt: nowIso,
    providers: current.providers.map((p) =>
      p.providerId === providerId ? { ...p, lastSyncedAt: nowIso } : p
    ),
  };
  saveMockState(updated);
  return updated;
}

export async function saveSettings(settings: AppSettings): Promise<AppSettings> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<AppSettings>('save_settings', { settings });
  }
  const current = loadMockState();
  saveMockState({ ...current, settings });
  return settings;
}

/** Asks the backend to show (`reveal`) or tuck away the docked Desktop HUD. */
export async function widgetEdgePeek(reveal: boolean): Promise<void> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('widget_edge_peek', { reveal });
  }
}

/** Clears the saved widget position and dock state. */
export async function resetWidgetPosition(): Promise<AppSettings> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<AppSettings>('reset_widget_position');
  }
  const current = loadMockState();
  const settings: AppSettings = {
    ...current.settings,
    widgetX: null,
    widgetY: null,
    widgetDocked: false,
    widgetLocked: false,
    widgetClickThrough: false,
  };
  saveMockState({ ...current, settings });
  return settings;
}

/** Fires in the widget window when the docked HUD finishes tucking away or starts to show. */
export async function subscribeWidgetEdge(onChange: (hidden: boolean) => void): Promise<() => void> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  const { getCurrentWebviewWindow } = await import('@tauri-apps/api/webviewWindow');
  return getCurrentWebviewWindow().listen<{ hidden: boolean }>('widget:edge', (event) => {
    onChange(event.payload.hidden);
  });
}

export async function setPopoverPinned(pinned: boolean): Promise<boolean> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<boolean>('set_popover_pinned', { pinned });
  }
  const current = loadMockState();
  saveMockState({ ...current, popoverPinned: pinned });
  return pinned;
}

export async function openDashboardWindow(tab?: string): Promise<void> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('open_dashboard', { tab: tab ?? null });
  }
}

/** Fires in the dashboard window when another window asks it to open a specific tab. */
export async function subscribeDashboardNavigation(
  onNavigate: (tab: string) => void
): Promise<() => void> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  const { getCurrentWebviewWindow } = await import('@tauri-apps/api/webviewWindow');
  return getCurrentWebviewWindow().listen<string>('dashboard:navigate', (event) => {
    onNavigate(event.payload);
  });
}

export async function getSanitizedDiagnostics(): Promise<string> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<string>('get_sanitized_diagnostics');
  }
  const current = loadMockState();
  return JSON.stringify(
    {
      app: 'TokenPulse',
      mode: 'browser-preview-sample-data',
      providers: current.providers.map((p) => ({
        ...p,
        accountLabel: p.accountLabel ? '[REDACTED]' : null,
      })),
    },
    null,
    2
  );
}

export async function subscribeUsageUpdates(
  onUpdate: (payload: AppStatePayload) => void
): Promise<() => void> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  const { listen } = await import('@tauri-apps/api/event');
  const unlisten = await listen<AppStatePayload>('usage:updated', (event) => {
    onUpdate(event.payload);
  });
  return unlisten;
}
