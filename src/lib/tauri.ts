import type { AppSettings, AppStatePayload, SubscriptionRecord } from '../types/models';
import { createInitialMockState } from './mockData';
import { advanceDateByCycle, formatLocalDateIso, localMidnight, parseLocalDate } from './subscriptions';

const MOCK_STORAGE_KEY = 'tokenpulse.preview.state.v3';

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

export async function saveSubscription(record: SubscriptionRecord): Promise<SubscriptionRecord[]> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<SubscriptionRecord[]>('save_subscription', { record });
  }
  const current = loadMockState();
  const stamped: SubscriptionRecord = { ...record, updatedAt: new Date().toISOString() };
  const exists = current.subscriptions.some((s) => s.id === stamped.id);
  const subscriptions = exists
    ? current.subscriptions.map((s) => (s.id === stamped.id ? stamped : s))
    : [...current.subscriptions, stamped];
  saveMockState({ ...current, subscriptions });
  return subscriptions;
}

export async function deleteSubscription(id: string): Promise<SubscriptionRecord[]> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<SubscriptionRecord[]>('delete_subscription', { id });
  }
  const current = loadMockState();
  const subscriptions = current.subscriptions.filter((s) => s.id !== id);
  saveMockState({ ...current, subscriptions });
  return subscriptions;
}

export async function markSubscriptionRenewed(id: string): Promise<SubscriptionRecord[]> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<SubscriptionRecord[]>('mark_subscription_renewed', { id });
  }
  const current = loadMockState();
  const today = localMidnight();
  const subscriptions = current.subscriptions.map((sub) => {
    if (sub.id !== id) return sub;
    const base = sub.nextRenewalDate ? parseLocalDate(sub.nextRenewalDate) ?? today : today;
    const anchor = base < today ? today : base;
    const next = advanceDateByCycle(anchor, sub.billingCycle, sub.customCycleDays);
    if (!next) return sub;
    return {
      ...sub,
      nextRenewalDate: formatLocalDateIso(next),
      updatedAt: new Date().toISOString(),
    };
  });
  saveMockState({ ...current, subscriptions });
  return subscriptions;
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

export async function setPopoverPinned(pinned: boolean): Promise<boolean> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    return invoke<boolean>('set_popover_pinned', { pinned });
  }
  const current = loadMockState();
  saveMockState({ ...current, popoverPinned: pinned });
  return pinned;
}

export async function openDashboardWindow(): Promise<void> {
  if (isTauriRuntime()) {
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('open_dashboard');
  }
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

export async function openExternalUrl(url: string): Promise<void> {
  if (isTauriRuntime()) {
    const { openUrl } = await import('@tauri-apps/plugin-opener');
    await openUrl(url);
    return;
  }
  window.open(url, '_blank', 'noopener,noreferrer');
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
