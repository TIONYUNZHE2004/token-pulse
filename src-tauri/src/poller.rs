use crate::models::{
    AppSettings, AppStatePayload, ProviderId, ProviderQuotaSnapshot, ProviderStatus,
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
use tokio::sync::{watch, RwLock};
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
                .map(|rem| format!("{:.0}% left", rem))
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

        loop {
            let interval_secs = state.settings.read().await.poll_interval_seconds.max(60);
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(interval_secs)) => {
                    let _ = poll_all_providers(state.clone(), &app, false, None).await;
                }
                changed = rx.changed() => {
                    if changed.is_err() {
                        break;
                    }
                    let _ = poll_all_providers(state.clone(), &app, true, None).await;
                }
            }
        }
    });
}
