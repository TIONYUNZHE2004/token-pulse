mod models;
mod poller;
mod providers;
mod storage;
mod wsl;

use crate::models::{
    AppSettings, AppStatePayload, ProviderId, ProviderQuotaSnapshot, SubscriptionRecord,
};
use crate::poller::{format_tray_tooltip, poll_all_providers, spawn_background_poller, AppRuntimeState};
use crate::storage::{advance_date_by_cycle, LocalStorage};
use chrono::{Local, NaiveDate, Utc};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, Rect, State, WindowEvent};
use tokio::sync::{watch, RwLock};

#[cfg(target_os = "windows")]
use tauri::window::{Effect, EffectState, EffectsBuilder};

fn show_dashboard_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("dashboard") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

fn position_popover_near_tray(app: &AppHandle, tray_rect: Rect) {
    let Some(popover) = app.get_webview_window("popover") else {
        return;
    };
    let Ok(win_size) = popover.outer_size() else {
        return;
    };
    let win_w = win_size.width as i32;
    let win_h = win_size.height as i32;

    let monitors = app.available_monitors().unwrap_or_default();
    let click_pos = tray_rect.position.to_physical::<i32>(1.0);
    let click_size = tray_rect.size.to_physical::<u32>(1.0);
    let icon_center_x = click_pos.x + (click_size.width as i32) / 2;
    let icon_center_y = click_pos.y + (click_size.height as i32) / 2;

    let active_monitor = monitors
        .into_iter()
        .find(|m| {
            let p = m.position();
            let s = m.size();
            icon_center_x >= p.x
                && icon_center_x <= p.x + s.width as i32
                && icon_center_y >= p.y
                && icon_center_y <= p.y + s.height as i32
        })
        .or_else(|| app.primary_monitor().ok().flatten());

    if let Some(monitor) = active_monitor {
        let scale = monitor.scale_factor();
        let margin = (12.0 * scale).round() as i32;
        let work = monitor.work_area();
        let wa_left = work.position.x;
        let wa_top = work.position.y;
        let wa_right = wa_left + work.size.width as i32;
        let wa_bottom = wa_top + work.size.height as i32;

        let desired_x = if icon_center_x > wa_left && icon_center_x < wa_right {
            icon_center_x - win_w / 2
        } else {
            wa_right - win_w - margin
        };
        let x = desired_x.clamp(wa_left + margin, (wa_right - win_w - margin).max(wa_left + margin));

        // Anchor above bottom taskbar, or below top taskbar
        let y = if icon_center_y < wa_top + work.size.height as i32 / 2 {
            wa_top + margin
        } else {
            (wa_bottom - win_h - margin).max(wa_top + margin)
        };

        let _ = popover.set_position(PhysicalPosition::new(x, y));
    }
}

fn toggle_popover(app: &AppHandle, rect: Rect) {
    let state = app.state::<Arc<AppRuntimeState>>();
    let Some(popover) = app.get_webview_window("popover") else {
        return;
    };

    if popover.is_visible().unwrap_or(false) {
        let _ = popover.hide();
        *state.last_popover_hidden.lock().unwrap() = Some(Instant::now());
        return;
    }

    // 250ms race guard: clicking tray icon while popover is open triggers Focus(false) first
    if let Some(hidden_at) = *state.last_popover_hidden.lock().unwrap() {
        if hidden_at.elapsed() < Duration::from_millis(250) {
            return;
        }
    }

    position_popover_near_tray(app, rect);
    let _ = popover.show();
    let _ = popover.set_focus();
}

#[tauri::command]
async fn get_app_state(state: State<'_, Arc<AppRuntimeState>>) -> Result<AppStatePayload, String> {
    let providers = state.snapshot_ordered().await;
    let subs = state.subscriptions.read().await.clone();
    let settings = state.settings.read().await.clone();
    Ok(state.build_payload(providers, subs, settings))
}

#[tauri::command]
async fn refresh_all_providers(
    app: AppHandle,
    state: State<'_, Arc<AppRuntimeState>>,
) -> Result<AppStatePayload, String> {
    let providers = poll_all_providers(state.inner().clone(), &app, true).await;
    let subs = state.subscriptions.read().await.clone();
    let settings = state.settings.read().await.clone();
    Ok(state.build_payload(providers, subs, settings))
}

#[tauri::command]
async fn save_subscription(
    app: AppHandle,
    state: State<'_, Arc<AppRuntimeState>>,
    mut record: SubscriptionRecord,
) -> Result<Vec<SubscriptionRecord>, String> {
    record.updated_at = Utc::now().to_rfc3339();
    let mut subs = state.subscriptions.write().await;
    if let Some(existing) = subs.iter_mut().find(|s| s.id == record.id) {
        *existing = record;
    } else {
        subs.push(record);
    }
    let cloned = subs.clone();
    state.storage.save_subscriptions(&cloned)?;

    let providers = state.snapshot_ordered().await;
    let settings = state.settings.read().await.clone();
    let payload = state.build_payload(providers, cloned.clone(), settings);
    let _ = app.emit("usage:updated", &payload);
    Ok(cloned)
}

#[tauri::command]
async fn delete_subscription(
    app: AppHandle,
    state: State<'_, Arc<AppRuntimeState>>,
    id: String,
) -> Result<Vec<SubscriptionRecord>, String> {
    let mut subs = state.subscriptions.write().await;
    subs.retain(|s| s.id != id);
    let cloned = subs.clone();
    state.storage.save_subscriptions(&cloned)?;

    let providers = state.snapshot_ordered().await;
    let settings = state.settings.read().await.clone();
    let payload = state.build_payload(providers, cloned.clone(), settings);
    let _ = app.emit("usage:updated", &payload);
    Ok(cloned)
}

#[tauri::command]
async fn mark_subscription_renewed(
    app: AppHandle,
    state: State<'_, Arc<AppRuntimeState>>,
    id: String,
) -> Result<Vec<SubscriptionRecord>, String> {
    let mut subs = state.subscriptions.write().await;
    let today = Local::now().date_naive();
    if let Some(sub) = subs.iter_mut().find(|s| s.id == id) {
        let base = sub
            .next_renewal_date
            .as_deref()
            .and_then(|s| NaiveDate::parse_from_str(s, "%Y-%m-%d").ok())
            .unwrap_or(today);
        let anchor = if base < today { today } else { base };
        if let Some(next) = advance_date_by_cycle(anchor, &sub.billing_cycle, sub.custom_cycle_days)
        {
            sub.next_renewal_date = Some(next.format("%Y-%m-%d").to_string());
            sub.updated_at = Utc::now().to_rfc3339();
        }
    }
    let cloned = subs.clone();
    state.storage.save_subscriptions(&cloned)?;

    let providers = state.snapshot_ordered().await;
    let settings = state.settings.read().await.clone();
    let payload = state.build_payload(providers, cloned.clone(), settings);
    let _ = app.emit("usage:updated", &payload);
    Ok(cloned)
}

#[tauri::command]
async fn save_settings(
    app: AppHandle,
    state: State<'_, Arc<AppRuntimeState>>,
    settings: AppSettings,
) -> Result<AppSettings, String> {
    state.storage.save_settings(&settings)?;
    *state.settings.write().await = settings.clone();

    let providers = state.snapshot_ordered().await;
    let subs = state.subscriptions.read().await.clone();
    let payload = state.build_payload(providers, subs, settings.clone());
    let _ = app.emit("usage:updated", &payload);
    Ok(settings)
}

#[tauri::command]
fn set_popover_pinned(state: State<'_, Arc<AppRuntimeState>>, pinned: bool) -> bool {
    let mut guard = state.popover_pinned.lock().unwrap();
    *guard = pinned;
    *guard
}

#[tauri::command]
fn open_dashboard(app: AppHandle) {
    show_dashboard_window(&app);
}

#[tauri::command]
async fn get_sanitized_diagnostics(
    state: State<'_, Arc<AppRuntimeState>>,
) -> Result<String, String> {
    let providers: Vec<ProviderQuotaSnapshot> = state
        .snapshot_ordered()
        .await
        .into_iter()
        .map(|mut p| {
            p.account_label = p.account_label.map(|_| "[REDACTED]".to_string());
            for src in &mut p.discovered_sources {
                src.account_hint = src.account_hint.as_ref().map(|_| "[REDACTED]".to_string());
            }
            p
        })
        .collect();
    serde_json::to_string_pretty(&serde_json::json!({
        "app": "TokenPulse",
        "version": env!("CARGO_PKG_VERSION"),
        "platform": std::env::consts::OS,
        "backdropMode": state.backdrop_mode,
        "providers": providers
    }))
    .map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // CRITICAL: single-instance MUST be registered first
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_dashboard_window(app);
        }))
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let data_dir = app
                .path()
                .app_data_dir()
                .unwrap_or_else(|_| std::env::temp_dir().join("token-pulse"));
            let storage = LocalStorage::new(data_dir);

            let cached = storage.load_cached_snapshots();
            let mut provider_map: HashMap<ProviderId, ProviderQuotaSnapshot> = HashMap::new();
            for snap in &cached {
                provider_map.insert(snap.provider_id, snap.clone());
            }
            let subs = storage.load_subscriptions();
            let settings = storage.load_settings();
            let (refresh_tx, _) = watch::channel(0u64);

            let http_client = reqwest::Client::builder()
                .timeout(Duration::from_secs(10))
                .build()
                .expect("failed to build reqwest client");

            let mut backdrop_mode = "solid".to_string();

            #[cfg(target_os = "windows")]
            {
                if let Some(popover) = app.get_webview_window("popover") {
                    let effects = EffectsBuilder::new()
                        .effect(Effect::Acrylic)
                        .effect(Effect::Blur)
                        .state(EffectState::Active)
                        .build();
                    if popover.set_effects(effects).is_ok() {
                        backdrop_mode = "acrylic".to_string();
                    }
                }
                if let Some(dashboard) = app.get_webview_window("dashboard") {
                    let effects = EffectsBuilder::new()
                        .effect(Effect::Mica)
                        .effect(Effect::Acrylic)
                        .state(EffectState::Active)
                        .build();
                    let _ = dashboard.set_effects(effects);
                }
            }

            let runtime_state = Arc::new(AppRuntimeState {
                storage,
                providers: RwLock::new(provider_map),
                subscriptions: RwLock::new(subs),
                settings: RwLock::new(settings),
                backoffs: Mutex::new(HashMap::new()),
                popover_pinned: Mutex::new(false),
                last_popover_hidden: Mutex::new(None),
                backdrop_mode,
                refresh_tx,
                http_client,
            });
            app.manage(runtime_state.clone());

            // Wire popover hide-on-blur (respecting Pin toggle + 250ms tray click guard)
            if let Some(popover) = app.get_webview_window("popover") {
                let state_for_blur = runtime_state.clone();
                let pop_clone = popover.clone();
                popover.on_window_event(move |event| {
                    if let WindowEvent::Focused(false) = event {
                        if !*state_for_blur.popover_pinned.lock().unwrap() {
                            *state_for_blur.last_popover_hidden.lock().unwrap() = Some(Instant::now());
                            let _ = pop_clone.hide();
                        }
                    }
                });
            }

            // Wire dashboard close-to-tray behavior
            if let Some(dashboard) = app.get_webview_window("dashboard") {
                let dash_clone = dashboard.clone();
                dashboard.on_window_event(move |event| {
                    if let WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let _ = dash_clone.hide();
                    }
                });
            }

            // Build native Windows system tray icon & context menu
            let open_dash = MenuItemBuilder::with_id("open_dashboard", "Open Dashboard").build(app)?;
            let refresh_now = MenuItemBuilder::with_id("refresh_now", "Refresh Quotas").build(app)?;
            let quit = MenuItemBuilder::with_id("quit", "Quit TokenPulse").build(app)?;
            let menu = MenuBuilder::new(app)
                .items(&[&open_dash, &refresh_now])
                .separator()
                .item(&quit)
                .build()?;

            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .tooltip(format_tray_tooltip(&cached))
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "open_dashboard" => show_dashboard_window(app),
                    "refresh_now" => {
                        let st = app.state::<Arc<AppRuntimeState>>();
                        let next = *st.refresh_tx.borrow() + 1;
                        let _ = st.refresh_tx.send(next);
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        rect,
                        ..
                    } = event
                    {
                        toggle_popover(tray.app_handle(), rect);
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            let _tray = tray_builder.build(app)?;

            spawn_background_poller(runtime_state, app.handle().clone());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_app_state,
            refresh_all_providers,
            save_subscription,
            delete_subscription,
            mark_subscription_renewed,
            save_settings,
            set_popover_pinned,
            open_dashboard,
            get_sanitized_diagnostics
        ])
        .run(tauri::generate_context!())
        .expect("error while running TokenPulse");
}
