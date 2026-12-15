export type ProviderId = 'antigravity' | 'claude' | 'chatgpt';

export type SkinId = 'graphite' | 'chroma' | 'tokyo' | 'stone';

export type WidgetMode = 'off' | 'desktop' | 'deck' | 'capsule';

export type ProviderStatus =
  | 'connected'
  | 'stale'
  | 'auth_expired'
  | 'rate_limited'
  | 'not_configured'
  | 'error';

export type SourceEnvironment =
  | 'windows_native'
  | 'wsl2'
  | 'antigravity_rpc'
  | 'browser_bridge'
  | 'linux_native';

export interface DiscoveredSource {
  id: string;
  providerId: ProviderId;
  environment: SourceEnvironment;
  distro?: string | null;
  label: string;
  pathOrEndpoint: string;
  accountHint?: string | null;
  active: boolean;
}

export interface QuotaWindow {
  id: string;
  label: string; // e.g. "Weekly Limit Remaining" | "5-Hour Limit Remaining"
  /** Remaining percentage in [0, 100] */
  remainingPercent: number;
  /** Total duration of the rolling window in seconds (e.g. 18_000 for 5h, 604_800 for 7d) */
  windowSeconds: number;
  /** ISO-8601 UTC timestamp when this window fully refreshes */
  resetsAt?: string | null;
  resetInSeconds?: number | null;
}

export interface QuotaGroup {
  id: string;
  title: string; // e.g. "Gemini Models" | "Claude and GPT Models"
  weeklyWindow?: QuotaWindow | null;
  fiveHourWindow?: QuotaWindow | null;
}

export interface ProviderQuotaSnapshot {
  providerId: ProviderId;
  displayName: string;
  planBadge: string;
  status: ProviderStatus;
  sourceEnv: SourceEnvironment;
  sourceLabel: string;
  accountLabel?: string | null;
  /** One or more quota groups (e.g. Antigravity has Gemini Models + Claude & GPT Models) */
  groups: QuotaGroup[];
  lastSyncedAt?: string | null;
  stale: boolean;
  lastError?: string | null;
  httpStatus?: number | null;
  discoveredSources: DiscoveredSource[];
}

export interface HistoryPoint {
  timestamp: string;
  providerId: ProviderId;
  fiveHourRemaining?: number | null;
  weeklyRemaining?: number | null;
  /** Quota group within the provider; null for rows recorded before per-group history. */
  groupId?: string | null;
}

export interface AppSettings {
  pollIntervalSeconds: number;
  notifyLowQuota: boolean;
  launchAtLogin: boolean;
  skin: SkinId;
  soundEnabled: boolean;
  widgetMode: WidgetMode;
  widgetOpacity: number;
  widgetLocked: boolean;
  widgetClickThrough: boolean;
  widgetX?: number | null;
  widgetY?: number | null;
  /** Desktop HUD is docked to the right screen edge. Set by the backend when it is dragged there. */
  widgetDocked?: boolean;
  /** When docked, the HUD tucks into the edge after the mouse leaves. */
  widgetEdgeAutohide: boolean;
  selectedSources: Partial<Record<ProviderId, string>>;
}

export interface AppStatePayload {
  providers: ProviderQuotaSnapshot[];
  history: HistoryPoint[];
  settings: AppSettings;
  backdropMode: string;
  popoverPinned: boolean;
  lastUpdatedAt: string;
  isSampleData: boolean;
}
