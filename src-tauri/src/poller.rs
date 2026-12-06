use crate::models::{
    AppSettings, AppStatePayload, ProviderId, ProviderQuotaSnapshot, ProviderStatus,
    SubscriptionRecord,
};
use crate::providers::chatgpt::ChatGptCodexAdapter;
use crate::providers::claude::ClaudeAdapter;
use crate::providers::google::GoogleGeminiAdapter;
use crate::providers::{select_preferred_source, DiscoveryContext, ProviderAdapter, ProviderError};
use crate::storage::LocalStorage;
use crate::wsl::discover_running_wsl_homes;
use chrono::Utc;
use std::collections::HashMap;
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
    pub subscriptions: RwLock<Vec<SubscriptionRecord>>,
    pub settings: RwLock<AppSettings>,
    pub backoffs: Mutex<HashMap<ProviderId, BackoffState>>,
    pub popover_pinned: Mutex<bool>,
    pub last_popover_hidden: Mutex<Option<Instant>>,
    pub backdrop_mode: String,
    pub refresh_tx: watch::Sender<u64>,
    pub http_client: reqwest::Client,
}

impl AppRuntimeState {
    pub fn build_payload(
        &self,
        providers_vec: Vec<ProviderQuotaSnapshot>,
        subs: Vec<SubscriptionRecord>,
        settings: AppSettings,
    ) -> AppStatePayload {
        let history = self.storage.load_history(30);
        let pinned = *self.popover_pinned.lock().unwrap();
        AppStatePayload {
            providers: providers_vec,
            subscriptions: subs,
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

pub async fn poll_all_providers(
    state: Arc<AppRuntimeState>,
    app: &AppHandle,
    force: bool,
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
            let chosen = select_preferred_source(&sources, pref.as_deref()).cloned();
            let result = match chosen {
                Some(mut src) => {
                    src.active = true;
                    let marked: Vec<_> = sources
                        .into_iter()
                        .map(|mut s| {
                            s.active = s.id == src.id;
                            s
                        })
                        .collect();
                    tokio::time::timeout(
                        Duration::from_secs(12),
                        adapter.fetch_quota(&ctx_clone, &src, marked),
                    )
                    .await
                    .unwrap_or_else(|_| Err(ProviderError::Network("Request timed out (12s)".into())))
                }
                None => Err(ProviderError::NotConfigured(format!(
                    "No {} credentials found on Windows or running WSL2 distros",
                    pid.display_name()
                ))),
            };
            (pid, prev, result)
        });
    }

    while let Some(Ok((pid, prev, result))) = set.join_next().await {
        match result {
            Ok(snap) => {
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
                        existing
                    }
                    _ => {
                        let mut s = ProviderQuotaSnapshot::not_configured(pid, err.to_string());
                        s.status = status;
                        s
                    }
                };
                map.insert(pid, next_snap);
            }
        }
    }

    let ordered = state.snapshot_ordered().await;
    let _ = state.storage.save_cached_snapshots(&ordered);
    let _ = state.storage.append_history(&ordered);

    if let Some(tray) = app.tray_by_id("main-tray") {
        let _ = tray.set_tooltip(Some(format_tray_tooltip(&ordered)));
    }

    let subs = state.subscriptions.read().await.clone();
    let payload = state.build_payload(ordered.clone(), subs, settings);
    let _ = app.emit("usage:updated", &payload);

    ordered
}

pub fn spawn_background_poller(state: Arc<AppRuntimeState>, app: AppHandle) {
    let mut rx = state.refresh_tx.subscribe();
    tauri::async_runtime::spawn(async move {
        let _ = poll_all_providers(state.clone(), &app, true).await;

        loop {
            let interval_secs = state.settings.read().await.poll_interval_seconds.max(60);
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(interval_secs)) => {
                    let _ = poll_all_providers(state.clone(), &app, false).await;
                }
                changed = rx.changed() => {
                    if changed.is_err() {
                        break;
                    }
                    let _ = poll_all_providers(state.clone(), &app, true).await;
                }
            }
        }
    });
}
