use crate::models::{
    display_percent, seconds_until_iso, AppSettings, AppStatePayload, ProviderId, ProviderQuotaSnapshot,
    ProviderStatus,
};
use crate::providers::chatgpt::ChatGptCodexAdapter;
use crate::providers::claude::ClaudeAdapter;
use crate::providers::google::GoogleGeminiAdapter;
use crate::providers::{DiscoveryContext, ProviderAdapter, ProviderError};
use crate::storage::LocalStorage;
use crate::wsl::discover_running_wsl_homes;
use chrono::Utc;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU64};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use tauri_plugin_notification::NotificationExt;
use tokio::sync::{watch, Notify, RwLock};
use tokio::task::JoinSet;

pub struct BackoffState {
    pub consecutive_failures: u32,
    pub retry_not_before: Option<Instant>,
}

pub struct AppRuntimeState {
    pub storage: LocalStorage,
    pub providers: RwLock<HashMap<ProviderId, ProviderQuotaSnapshot>>,
    pub settings: RwLock<AppSettings>,
    pub backoffs: Mutex<HashMap<ProviderId, BackoffState>>,
    pub popover_pinned: Mutex<bool>,
    pub last_popover_hidden: Mutex<Option<Instant>>,
    pub applying_widget: AtomicBool,
    pub widget_drag_gen: AtomicU64,
    pub backdrop_mode: String,
    pub refresh_tx: watch::Sender<u64>,
    pub http_client: reqwest::Client,
    /// Quota windows already announced as low; cleared when they recover.
    pub low_quota_alerted: Mutex<HashSet<String>>,
    /// Held for the whole of a poll so a manual refresh and a scheduled poll never overlap.
    pub poll_lock: tokio::sync::Mutex<()>,
    /// Signalled when the poll interval changes, so the scheduler re-times its next poll at once.
    pub poll_interval_changed: Notify,
    /// Desktop HUD is currently tucked into the right screen edge.
    pub widget_edge_hidden: AtomicBool,
    /// Bumped by every slide animation so a newer one stops an older one.
    pub widget_anim_gen: AtomicU64,
    /// `Moved` events before this instant come from our own set_position calls.
    pub widget_programmatic_until: Mutex<Option<Instant>>,
    /// When the user last dragged the widget; a drag in progress must not be hidden.
    pub widget_last_user_move: Mutex<Option<Instant>>,
}

/// Matches the "Low quota alert (<15%)" setting and the critical colour in the UI.
pub const LOW_QUOTA_PERCENT: f64 = 15.0;

pub struct LowQuotaAlert {
    pub title: String,
    pub body: String,
}

fn format_reset(secs: u64) -> String {
    let (d, h, m) = (secs / 86_400, (secs % 86_400) / 3600, (secs % 3600) / 60);
    if d > 0 {
        format!("{d}d {h}h")
    } else if h > 0 {
        format!("{h}h {m}m")
    } else {
        format!("{}m", m.max(1))
    }
}

/// Returns an alert for each window that has just dropped below `LOW_QUOTA_PERCENT`.
/// `alerted` remembers announced windows so each drop alerts once; a window is
/// forgotten when it recovers (e.g. after its reset), so the next drop alerts again.
/// Only pass snapshots fetched successfully in this poll.
pub fn collect_low_quota_alerts(
    fresh: &[ProviderQuotaSnapshot],
    alerted: &mut HashSet<String>,
) -> Vec<LowQuotaAlert> {
    let now = Utc::now();
    let mut alerts = Vec::new();
    for snap in fresh.iter().filter(|s| !s.stale) {
        let multi = snap.groups.len() > 1;
        for group in &snap.groups {
            for (kind, window) in [("5-Hour", &group.five_hour_window), ("Weekly", &group.weekly_window)] {
                let Some(w) = window else { continue };
                let key = format!("{}:{}:{}", snap.provider_id.as_str(), group.id, w.id);
                if w.remaining_percent >= LOW_QUOTA_PERCENT {
                    alerted.remove(&key);
                    continue;
                }
                if !alerted.insert(key) {
                    continue;
                }
                let name = if multi {
                    format!("{} · {}", snap.display_name, group.title)
                } else {
                    snap.display_name.clone()
                };
                let reset = w
                    .resets_at
                    .as_deref()
                    .and_then(|iso| seconds_until_iso(iso, now))
                    .map(|s| format!(" · resets in {}", format_reset(s)))
                    .unwrap_or_default();
                alerts.push(LowQuotaAlert {
                    title: format!("{name}: quota low"),
                    body: format!("{kind} limit: {}% left{reset}", display_percent(w.remaining_percent)),
                });
            }
        }
    }
    alerts
}

impl AppRuntimeState {
    pub fn build_payload(
        &self,
        providers_vec: Vec<ProviderQuotaSnapshot>,
        settings: AppSettings,
    ) -> AppStatePayload {
        let history = self.storage.load_history(30);
        let pinned = *self.popover_pinned.lock().unwrap();
        AppStatePayload {
            providers: providers_vec,
            history,
            settings,
            backdrop_mode: self.backdrop_mode.clone(),
            popover_pinned: pinned,
            last_updated_at: Utc::now().to_rfc3339(),
            is_sample_data: false,
        }
    }

    pub async fn snapshot_ordered(&self) -> Vec<ProviderQuotaSnapshot> {
        let map = self.providers.read().await;
        [ProviderId::Antigravity, ProviderId::Claude, ProviderId::Chatgpt]
            .into_iter()
            .map(|id| {
                map.get(&id).cloned().unwrap_or_else(|| {
                    ProviderQuotaSnapshot::not_configured(id, "Provider not yet synced")
                })
            })
            .collect()
    }
}

pub fn format_tray_tooltip(snapshots: &[ProviderQuotaSnapshot]) -> String {
    let parts: Vec<String> = snapshots
        .iter()
        .map(|s| {
            let pct = s
                .lowest_remaining()
                .map(|rem| format!("{}% left", display_percent(rem)))
                .unwrap_or_else(|| "--".to_string());
            format!("{} {}", s.display_name, pct)
        })
        .collect();
    format!("TokenPulse — {}", parts.join(" · "))
}

/// Polls every provider, or only `only` when given (the Sources tab "Test" button).
pub async fn poll_all_providers(
    state: Arc<AppRuntimeState>,
    app: &AppHandle,
    force: bool,
    only: Option<ProviderId>,
) -> Vec<ProviderQuotaSnapshot> {
    // Forced polls (manual refresh, tray, Test) wait for a running poll to finish.
    // Scheduled polls skip their turn instead of queueing a duplicate.
    let _poll_guard = if force {
        state.poll_lock.lock().await
    } else {
        match state.poll_lock.try_lock() {
            Ok(guard) => guard,
            Err(_) => return state.snapshot_ordered().await,
        }
    };

    let wsl_homes = discover_running_wsl_homes().await;
    let ctx = DiscoveryContext {
        native_home: dirs::home_dir(),
        app_data_dir: dirs::config_dir(),
        wsl_homes,
        http_client: state.http_client.clone(),
    };
    let settings = state.settings.read().await.clone();

    let adapters: Vec<Arc<dyn ProviderAdapter>> = vec![
        Arc::new(GoogleGeminiAdapter),
        Arc::new(ClaudeAdapter),
        Arc::new(ChatGptCodexAdapter),
    ];

    let mut set = JoinSet::new();
    for adapter in adapters {
        let pid = adapter.id();
        if only.is_some_and(|o| o != pid) {
            continue;
        }
        if !force {
            let backoff_map = state.backoffs.lock().unwrap();
            if let Some(b) = backoff_map.get(&pid) {
                if let Some(until) = b.retry_not_before {
                    if Instant::now() < until {
                        continue;
                    }
                }
            }
        }

        let ctx_clone = ctx.clone();
        let pref = settings.selected_sources.get(&pid).cloned();
        let prev = state.providers.read().await.get(&pid).cloned();

        set.spawn(async move {
            let sources = adapter.discover_sources(&ctx_clone).await;
            if sources.is_empty() {
                return (
                    pid,
                    prev,
                    Vec::new(),
                    Err(ProviderError::NotConfigured(format!(
                        "No {} CLI or credentials found on Windows or running WSL2 distros",
                        pid.display_name()
                    ))),
                );
            }

            // Build ordered candidate queue: user-pinned source first, then automatic fallback through all discovered sources
            let mut ordered_candidates = Vec::new();
            if let Some(pref_id) = pref.as_deref() {
                if let Some(found) = sources.iter().find(|s| s.id == pref_id) {
                    ordered_candidates.push(found.clone());
                }
            }
            for s in &sources {
                if !ordered_candidates.iter().any(|c| c.id == s.id) {
                    ordered_candidates.push(s.clone());
                }
            }

            let mut last_err: Option<ProviderError> = None;
            for candidate in ordered_candidates {
                let marked: Vec<_> = sources
                    .iter()
                    .cloned()
                    .map(|mut s| {
                        s.active = s.id == candidate.id;
                        s
                    })
                    .collect();

                let attempt = tokio::time::timeout(
                    Duration::from_secs(25),
                    adapter.fetch_quota(&ctx_clone, &candidate, marked),
                )
                .await
                .unwrap_or_else(|_| Err(ProviderError::Network("Request timed out (25s)".into())));

                match attempt {
                    Ok(snap) => return (pid, prev, sources, Ok(snap)),
                    Err(err) => {
                        last_err = Some(err);
                    }
                }
            }

            let final_err = last_err.unwrap_or_else(|| {
                ProviderError::NotConfigured(format!(
                    "Unable to fetch {} quota from any discovered source",
                    pid.display_name()
                ))
            });
            (pid, prev, sources, Err(final_err))
        });
    }

    // Providers fetched successfully in this run; only these get new history rows.
    let mut fresh: HashSet<ProviderId> = HashSet::new();
    while let Some(Ok((pid, prev, discovered_sources, result))) = set.join_next().await {
        match result {
            Ok(snap) => {
                fresh.insert(pid);
                {
                    let mut backoffs = state.backoffs.lock().unwrap();
                    backoffs.remove(&pid);
                }
                let mut map = state.providers.write().await;
                map.insert(pid, snap);
            }
            Err(err) => {
                let mut status = ProviderStatus::Error;
                let mut retry_secs: Option<u64> = None;
                match &err {
                    ProviderError::NotConfigured(_) => status = ProviderStatus::NotConfigured,
                    ProviderError::AuthExpired(_) => status = ProviderStatus::AuthExpired,
                    ProviderError::RateLimited { retry_after_secs, .. } => {
                        status = ProviderStatus::RateLimited;
                        retry_secs = *retry_after_secs;
                    }
                    ProviderError::Network(_) | ProviderError::Parse(_) => {
                        status = ProviderStatus::Stale;
                    }
                }

                if matches!(status, ProviderStatus::RateLimited | ProviderStatus::Stale) {
                    let mut backoffs = state.backoffs.lock().unwrap();
                    let entry = backoffs.entry(pid).or_insert(BackoffState {
                        consecutive_failures: 0,
                        retry_not_before: None,
                    });
                    entry.consecutive_failures = entry.consecutive_failures.saturating_add(1);
                    let wait = retry_secs.unwrap_or_else(|| {
                        let base = 60u64.saturating_mul(1u64 << entry.consecutive_failures.min(4));
                        base.min(900)
                    });
                    entry.retry_not_before = Some(Instant::now() + Duration::from_secs(wait));
                }

                let mut map = state.providers.write().await;
                let next_snap = match prev {
                    Some(mut existing) if !existing.groups.is_empty() => {
                        existing.stale = true;
                        existing.status = status;
                        existing.last_error = Some(err.to_string());
                        if !discovered_sources.is_empty() {
                            existing.discovered_sources = discovered_sources;
                        }
                        existing
                    }
                    _ => {
                        let mut s = ProviderQuotaSnapshot::not_configured(pid, err.to_string());
                        s.status = status;
                        // ALWAYS preserve discovered_sources so user sees Win11 & WSL2 paths even on 401!
                        s.discovered_sources = discovered_sources;
                        s
                    }
                };
                map.insert(pid, next_snap);
            }
        }
    }

    let ordered = state.snapshot_ordered().await;
    let _ = state.storage.save_cached_snapshots(&ordered);
    let fresh_snaps: Vec<ProviderQuotaSnapshot> = ordered
        .iter()
        .filter(|s| fresh.contains(&s.provider_id))
        .cloned()
        .collect();
    let _ = state.storage.append_history(&fresh_snaps);

    if settings.notify_low_quota {
        let alerts = {
            let mut alerted = state.low_quota_alerted.lock().unwrap();
            collect_low_quota_alerts(&fresh_snaps, &mut alerted)
        };
        for alert in alerts {
            let _ = app
                .notification()
                .builder()
                .title(alert.title)
                .body(alert.body)
                .show();
        }
    }

    if let Some(tray) = app.tray_by_id("main-tray") {
        let _ = tray.set_tooltip(Some(format_tray_tooltip(&ordered)));
    }

    let payload = state.build_payload(ordered.clone(), settings);
    let _ = app.emit("usage:updated", &payload);

    ordered
}

pub fn spawn_background_poller(state: Arc<AppRuntimeState>, app: AppHandle) {
    let mut rx = state.refresh_tx.subscribe();
    tauri::async_runtime::spawn(async move {
        let _ = poll_all_providers(state.clone(), &app, true, None).await;
        let mut last_poll = Instant::now();

        loop {
            // Deadline is recomputed every turn, so an interval change re-times the pending poll.
            let interval_secs = state.settings.read().await.poll_interval_seconds.max(60);
            let deadline = last_poll + Duration::from_secs(interval_secs);
            tokio::select! {
                _ = tokio::time::sleep_until(tokio::time::Instant::from_std(deadline)) => {
                    let _ = poll_all_providers(state.clone(), &app, false, None).await;
                    last_poll = Instant::now();
                }
                changed = rx.changed() => {
                    if changed.is_err() {
                        break;
                    }
                    let _ = poll_all_providers(state.clone(), &app, true, None).await;
                    last_poll = Instant::now();
                }
                _ = state.poll_interval_changed.notified() => {}
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{QuotaGroup, QuotaWindow};

    fn claude(five_hour: f64, stale: bool) -> ProviderQuotaSnapshot {
        let mut s = ProviderQuotaSnapshot::not_configured(ProviderId::Claude, "");
        s.stale = stale;
        s.groups = vec![QuotaGroup {
            id: "claude-pro".into(),
            title: "Claude Subscription".into(),
            weekly_window: None,
            five_hour_window: Some(QuotaWindow {
                id: "claude_5h".into(),
                label: "5-Hour Limit Remaining".into(),
                remaining_percent: five_hour,
                window_seconds: 18_000,
                resets_at: None,
                reset_in_seconds: None,
            }),
        }];
        s
    }

    #[test]
    fn alerts_once_per_drop_and_rearms_after_recovery() {
        let mut alerted = HashSet::new();
        let first = collect_low_quota_alerts(&[claude(12.0, false)], &mut alerted);
        assert_eq!(first.len(), 1);
        assert_eq!(first[0].title, "Claude: quota low");
        assert_eq!(first[0].body, "5-Hour limit: 12% left");
        // Still low on the next poll: no repeat.
        assert!(collect_low_quota_alerts(&[claude(9.0, false)], &mut alerted).is_empty());
        // Recovers, then drops again: alerts again.
        assert!(collect_low_quota_alerts(&[claude(80.0, false)], &mut alerted).is_empty());
        assert_eq!(collect_low_quota_alerts(&[claude(5.0, false)], &mut alerted).len(), 1);
    }

    #[test]
    fn ignores_stale_snapshots_and_healthy_windows() {
        let mut alerted = HashSet::new();
        assert!(collect_low_quota_alerts(&[claude(3.0, true)], &mut alerted).is_empty());
        assert!(collect_low_quota_alerts(&[claude(15.0, false)], &mut alerted).is_empty());
    }
}
