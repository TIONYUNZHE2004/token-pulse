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

export type BillingCycle = 'monthly' | 'annual' | 'quarterly' | 'custom_days' | 'one_time';

export type LifecycleMode = 'auto_renew' | 'fixed_expiry';

export type SubscriptionStatus = 'active' | 'cancelled' | 'paused';

export type RenewalUrgency =
  | 'ok'
  | 'upcoming'
  | 'urgent'
  | 'due_today'
  | 'expired'
  | 'unconfigured';

export interface SubscriptionAlerts {
  enabled: boolean;
  alertDaysBefore: number;
  desktopNotification: boolean;
  lastNotifiedAt?: string | null;
}

export interface SubscriptionRecord {
  id: string;
  providerId: ProviderId;
  planName: string;
  accountLabel?: string | null;
  status: SubscriptionStatus;
  billingCycle: BillingCycle;
  customCycleDays?: number | null;
  lifecycleMode: LifecycleMode;
  autoRollover: boolean;
  startDate?: string | null;
  nextRenewalDate: string | null;
  planExpiryDate?: string | null;
  alerts: SubscriptionAlerts;
  manageUrl?: string | null;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ComputedSubscriptionState {
  record: SubscriptionRecord;
  daysRemaining: number | null;
  effectiveDateType: 'renewal' | 'expiry' | null;
  effectiveDate: string | null;
  urgency: RenewalUrgency;
  shortLabel: string;
}

export interface HistoryPoint {
  timestamp: string;
  providerId: ProviderId;
  fiveHourRemaining?: number | null;
  weeklyRemaining?: number | null;
}

export interface AppSettings {
  pollIntervalSeconds: number;
  pauseWhenIdle: boolean;
  notifyLowQuota: boolean;
  notifyRenewals: boolean;
  launchAtLogin: boolean;
  skin: SkinId;
  soundEnabled: boolean;
  widgetMode: WidgetMode;
  widgetOpacity: number;
  widgetLocked: boolean;
  widgetClickThrough: boolean;
  widgetX?: number | null;
  widgetY?: number | null;
  selectedSources: Partial<Record<ProviderId, string>>;
}

export interface AppStatePayload {
  providers: ProviderQuotaSnapshot[];
  subscriptions: SubscriptionRecord[];
  history: HistoryPoint[];
  settings: AppSettings;
  backdropMode: string;
  popoverPinned: boolean;
  lastUpdatedAt: string;
  isSampleData: boolean;
}
