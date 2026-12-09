use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProviderId {
    Antigravity,
    Claude,
    Chatgpt,
}

impl ProviderId {
    pub fn as_str(&self) -> &'static str {
        match self {
            ProviderId::Antigravity => "antigravity",
            ProviderId::Claude => "claude",
            ProviderId::Chatgpt => "chatgpt",
        }
    }

    pub fn display_name(&self) -> &'static str {
        match self {
            ProviderId::Antigravity => "Google AI Pro",
            ProviderId::Claude => "Claude",
            ProviderId::Chatgpt => "ChatGPT",
        }
    }

    pub fn default_plan_badge(&self) -> &'static str {
        match self {
            ProviderId::Antigravity => "Antigravity",
            ProviderId::Claude => "Pro",
            ProviderId::Chatgpt => "Business Team",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProviderStatus {
    Connected,
    Stale,
    AuthExpired,
    RateLimited,
    NotConfigured,
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SourceEnvironment {
    WindowsNative,
    Wsl2,
    AntigravityRpc,
    BrowserBridge,
    LinuxNative,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredSource {
    pub id: String,
    pub provider_id: ProviderId,
    pub environment: SourceEnvironment,
    pub distro: Option<String>,
    pub label: String,
    pub path_or_endpoint: String,
    pub account_hint: Option<String>,
    pub active: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaWindow {
    pub id: String,
    pub label: String,
    /// Remaining quota percentage in [0.0, 100.0]
    pub remaining_percent: f64,
    /// Total duration of the rolling window in seconds (e.g. 18_000 for 5h, 604_800 for 7d)
    pub window_seconds: u64,
    /// ISO-8601 UTC timestamp when this window refreshes
    pub resets_at: Option<String>,
    pub reset_in_seconds: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct QuotaGroup {
    pub id: String,
    pub title: String,
    pub weekly_window: Option<QuotaWindow>,
    pub five_hour_window: Option<QuotaWindow>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderQuotaSnapshot {
    pub provider_id: ProviderId,
    pub display_name: String,
    pub plan_badge: String,
    pub status: ProviderStatus,
    pub source_env: SourceEnvironment,
    pub source_label: String,
    pub account_label: Option<String>,
    pub groups: Vec<QuotaGroup>,
    pub last_synced_at: Option<String>,
    pub stale: bool,
    pub last_error: Option<String>,
    pub http_status: Option<u16>,
    pub discovered_sources: Vec<DiscoveredSource>,
}

impl ProviderQuotaSnapshot {
    pub fn not_configured(provider_id: ProviderId, detail: impl Into<String>) -> Self {
        Self {
            provider_id,
            display_name: provider_id.display_name().to_string(),
            plan_badge: provider_id.default_plan_badge().to_string(),
            status: ProviderStatus::NotConfigured,
            source_env: SourceEnvironment::WindowsNative,
            source_label: "Not connected".to_string(),
            account_label: None,
            groups: Vec::new(),
            last_synced_at: None,
            stale: false,
            last_error: Some(detail.into()),
            http_status: None,
            discovered_sources: Vec::new(),
        }
    }

    pub fn lowest_remaining(&self) -> Option<f64> {
        let mut min_val: Option<f64> = None;
        for g in &self.groups {
            for w in [g.five_hour_window.as_ref(), g.weekly_window.as_ref()]
                .into_iter()
                .flatten()
            {
                min_val = Some(match min_val {
                    Some(prev) => prev.min(w.remaining_percent),
                    None => w.remaining_percent,
                });
            }
        }
        min_val
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum BillingCycle {
    Monthly,
    Annual,
    Quarterly,
    CustomDays,
    OneTime,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LifecycleMode {
    AutoRenew,
    FixedExpiry,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SubscriptionStatus {
    Active,
    Cancelled,
    Paused,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubscriptionAlerts {
    pub enabled: bool,
    pub alert_days_before: i64,
    pub desktop_notification: bool,
    pub last_notified_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubscriptionRecord {
    pub id: String,
    pub provider_id: ProviderId,
    pub plan_name: String,
    pub account_label: Option<String>,
    pub status: SubscriptionStatus,
    pub billing_cycle: BillingCycle,
    pub custom_cycle_days: Option<u32>,
    pub lifecycle_mode: LifecycleMode,
    pub auto_rollover: bool,
    pub start_date: Option<String>,
    /// Local calendar date YYYY-MM-DD
    pub next_renewal_date: Option<String>,
    /// Optional hard expiry date YYYY-MM-DD
    pub plan_expiry_date: Option<String>,
    pub alerts: SubscriptionAlerts,
    pub manage_url: Option<String>,
    pub notes: Option<String>,
    pub created_at: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPoint {
    pub timestamp: String,
    pub provider_id: ProviderId,
    pub five_hour_remaining: Option<f64>,
    pub weekly_remaining: Option<f64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WidgetMode {
    Off,
    Desktop,
    #[serde(alias = "pill")]
    Deck,
    Capsule,
}

impl Default for WidgetMode {
    fn default() -> Self {
        WidgetMode::Desktop
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub poll_interval_seconds: u64,
    pub pause_when_idle: bool,
    pub notify_low_quota: bool,
    pub notify_renewals: bool,
    pub launch_at_login: bool,
    #[serde(default = "default_skin")]
    pub skin: String,
    #[serde(default)]
    pub sound_enabled: bool,
    #[serde(default)]
    pub widget_mode: WidgetMode,
    #[serde(default = "default_widget_opacity")]
    pub widget_opacity: u8,
    #[serde(default)]
    pub widget_locked: bool,
    #[serde(default)]
    pub widget_click_through: bool,
    #[serde(default)]
    pub widget_x: Option<i32>,
    #[serde(default)]
    pub widget_y: Option<i32>,
    pub selected_sources: HashMap<ProviderId, String>,
}

fn default_skin() -> String {
    "graphite".to_string()
}

fn default_widget_opacity() -> u8 {
    78
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            poll_interval_seconds: 180,
            pause_when_idle: true,
            notify_low_quota: true,
            notify_renewals: true,
            launch_at_login: false,
            skin: default_skin(),
            sound_enabled: false,
            widget_mode: WidgetMode::Desktop,
            widget_opacity: default_widget_opacity(),
            widget_locked: false,
            widget_click_through: false,
            widget_x: None,
            widget_y: None,
            selected_sources: HashMap::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppStatePayload {
    pub providers: Vec<ProviderQuotaSnapshot>,
    pub subscriptions: Vec<SubscriptionRecord>,
    pub history: Vec<HistoryPoint>,
    pub settings: AppSettings,
    pub backdrop_mode: String,
    pub popover_pinned: bool,
    pub last_updated_at: String,
    pub is_sample_data: bool,
}

pub fn seconds_until_iso(iso: &str, now: DateTime<Utc>) -> Option<u64> {
    let dt = DateTime::parse_from_rfc3339(iso).ok()?.with_timezone(&Utc);
    let diff = dt.signed_duration_since(now).num_seconds();
    Some(diff.max(0) as u64)
}
