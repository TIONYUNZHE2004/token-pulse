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
            ProviderId::Antigravity => "Google AI",
            ProviderId::Claude => "Claude",
            ProviderId::Chatgpt => "ChatGPT",
        }
    }

    pub fn default_plan_badge(&self) -> &'static str {
        match self {
            ProviderId::Antigravity => "Antigravity",
            ProviderId::Claude => "Subscription",
            ProviderId::Chatgpt => "Codex",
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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryPoint {
    pub timestamp: String,
    pub provider_id: ProviderId,
    pub five_hour_remaining: Option<f64>,
    pub weekly_remaining: Option<f64>,
    /// Quota group within the provider (e.g. Gemini vs Claude & GPT); None for rows before per-group history.
    pub group_id: Option<String>,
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
    pub notify_low_quota: bool,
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
    /// Desktop HUD is docked to the right screen edge (set by dragging it there).
    /// Owned by the backend, like `widget_x`/`widget_y`.
    #[serde(default)]
    pub widget_docked: bool,
    /// When docked, the HUD slides into the edge after the mouse leaves.
    #[serde(default = "default_true")]
    pub widget_edge_autohide: bool,
    pub selected_sources: HashMap<ProviderId, String>,
}

fn default_skin() -> String {
    "graphite".to_string()
}

fn default_true() -> bool {
    true
}

fn default_widget_opacity() -> u8 {
    78
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            poll_interval_seconds: 180,
            notify_low_quota: true,
            launch_at_login: false,
            skin: default_skin(),
            sound_enabled: false,
            widget_mode: WidgetMode::Desktop,
            widget_opacity: default_widget_opacity(),
            widget_locked: false,
            widget_click_through: false,
            widget_x: None,
            widget_y: None,
            widget_docked: false,
            widget_edge_autohide: true,
            selected_sources: HashMap::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppStatePayload {
    pub providers: Vec<ProviderQuotaSnapshot>,
    pub history: Vec<HistoryPoint>,
    pub settings: AppSettings,
    pub backdrop_mode: String,
    pub popover_pinned: bool,
    pub last_updated_at: String,
    pub is_sample_data: bool,
}

/// Remaining-% for display: rounded down so it never overstates what is left, except that a
/// sliver above zero shows as 1 (0.4 -> 1). Mirrors `displayPercent` in `src/lib/pacing.ts`.
pub fn display_percent(raw: f64) -> u8 {
    let p = raw.clamp(0.0, 100.0);
    if p > 0.0 && p < 1.0 {
        1
    } else {
        p.floor() as u8
    }
}

pub fn seconds_until_iso(iso: &str, now: DateTime<Utc>) -> Option<u64> {
    let dt = DateTime::parse_from_rfc3339(iso).ok()?.with_timezone(&Utc);
    let diff = dt.signed_duration_since(now).num_seconds();
    Some(diff.max(0) as u64)
}

#[cfg(test)]
mod tests {
    use super::display_percent;

    #[test]
    fn display_percent_rounds_down_but_keeps_slivers_visible() {
        assert_eq!(display_percent(99.6), 99);
        assert_eq!(display_percent(100.0), 100);
        assert_eq!(display_percent(0.4), 1);
        assert_eq!(display_percent(0.0), 0);
        assert_eq!(display_percent(66.895), 66);
        assert_eq!(display_percent(14.6), 14);
    }
}
