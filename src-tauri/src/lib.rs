mod models;
mod poller;
mod providers;
mod storage;
mod wsl;

use crate::models::{
    AppSettings, AppStatePayload, ProviderId, ProviderQuotaSnapshot, WidgetMode,
};
use crate::poller::{
    format_tray_tooltip, poll_all_providers, spawn_background_poller, AppRuntimeState,
};
use crate::storage::LocalStorage;
use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::menu::{MenuBuilder, MenuItemBuilder};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{
    AppHandle, Emitter, Manager, Monitor, PhysicalPosition, PhysicalSize, Rect, State, WindowEvent,
};
use tokio::sync::{watch, RwLock};

#[cfg(target_os = "windows")]
use tauri::window::{Effect, EffectState, EffectsBuilder};

const POPOVER_LOGICAL_WIDTH: f64 = 400.0;
const POPOVER_LOGICAL_HEIGHT: f64 = 620.0;
const WIDGET_DESKTOP_LOGICAL_WIDTH: f64 = 364.0;
const WIDGET_DESKTOP_LOGICAL_HEIGHT: f64 = 444.0;
const WIDGET_DECK_LOGICAL_WIDTH: f64 = 436.0;
const WIDGET_DECK_LOGICAL_HEIGHT: f64 = 50.0;
const WIDGET_CAPSULE_LOGICAL_WIDTH: f64 = 290.0;
const WIDGET_CAPSULE_LOGICAL_HEIGHT: f64 = 38.0;

struct MonitorLayout {
    win_w: u32,
    win_h: u32,
    wa_left: i32,
    wa_top: i32,
    wa_right: i32,
    wa_bottom: i32,
    margin: i32,
}

fn compute_monitor_layout(monitor: &Monitor, logical_w: f64, logical_h: f64) -> MonitorLayout {
    let scale = monitor.scale_factor().max(0.5);
    let margin = (12.0 * scale).round() as i32;
    let work = monitor.work_area();
    let wa_left = work.position.x;
    let wa_top = work.position.y;
    let wa_w = work.size.width as i32;
    let wa_h = work.size.height as i32;
    let max_w = (wa_w - margin * 2).max(240);
    let max_h = (wa_h - margin * 2).max(48);
    let win_w = ((logical_w * scale).round() as i32).min(max_w).max(1) as u32;
    let win_h = ((logical_h * scale).round() as i32).min(max_h).max(1) as u32;
    MonitorLayout {
        win_w,
        win_h,
        wa_left,
        wa_top,
        wa_right: wa_left + wa_w,
        wa_bottom: wa_top + wa_h,
        margin,
    }
}

fn monitor_contains_point(m: &Monitor, x: i32, y: i32) -> bool {
    let p = m.position();
    let s = m.size();
    x >= p.x && x <= p.x + s.width as i32 && y >= p.y && y <= p.y + s.height as i32
}

fn show_dashboard_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("dashboard") {
        // Rescue dashboard onto primary monitor if its previous external monitor was unplugged
        let monitors = app.available_monitors().unwrap_or_default();
        if let Ok(pos) = win.outer_position() {
            let on_any = monitors
                .iter()
                .any(|m| monitor_contains_point(m, pos.x + 40, pos.y + 40));
            if !on_any {
                if let Ok(Some(primary)) = app.primary_monitor() {
                    let layout = compute_monitor_layout(&primary, 980.0, 680.0);
                    let x = layout.wa_left
                        + ((layout.wa_right - layout.wa_left - layout.win_w as i32) / 2)
                            .max(layout.margin);
                    let y = layout.wa_top
                        + ((layout.wa_bottom - layout.wa_top - layout.win_h as i32) / 2)
                            .max(layout.margin);
                    let _ = win.set_position(PhysicalPosition::new(x, y));
                    let _ = win.set_size(PhysicalSize::new(layout.win_w, layout.win_h));
                }
            }
        }
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
}

fn position_popover_near_tray(app: &AppHandle, tray_rect: Rect) {
    let Some(popover) = app.get_webview_window("popover") else {
        return;
    };

    let monitors = app.available_monitors().unwrap_or_default();
    let click_pos = tray_rect.position.to_physical::<i32>(1.0);
    let click_size = tray_rect.size.to_physical::<u32>(1.0);
    let icon_center_x = click_pos.x + (click_size.width as i32) / 2;
    let icon_center_y = click_pos.y + (click_size.height as i32) / 2;

    let active_monitor = monitors
        .into_iter()
        .find(|m| monitor_contains_point(m, icon_center_x, icon_center_y))
        .or_else(|| app.primary_monitor().ok().flatten());

    if let Some(monitor) = active_monitor {
        let layout =
            compute_monitor_layout(&monitor, POPOVER_LOGICAL_WIDTH, POPOVER_LOGICAL_HEIGHT);
        let win_w = layout.win_w as i32;
        let win_h = layout.win_h as i32;

        let desired_x = if icon_center_x > layout.wa_left && icon_center_x < layout.wa_right {
            icon_center_x - win_w / 2
        } else {
            layout.wa_right - win_w - layout.margin
        };
        let x = desired_x.clamp(
            layout.wa_left + layout.margin,
            (layout.wa_right - win_w - layout.margin).max(layout.wa_left + layout.margin),
        );

        let y = if icon_center_y < layout.wa_top + (layout.wa_bottom - layout.wa_top) / 2 {
            layout.wa_top + layout.margin
        } else {
            (layout.wa_bottom - win_h - layout.margin).max(layout.wa_top + layout.margin)
        };

        // Move to target monitor first so Windows applies the target monitor's DPI context,
        // then enforce exact physical size for that DPI, then re-lock position.
        let _ = popover.set_position(PhysicalPosition::new(x, y));
        let _ = popover.set_size(PhysicalSize::new(layout.win_w, layout.win_h));
        let _ = popover.set_position(PhysicalPosition::new(x, y));
    }
}

fn clamp_popover_for_current_monitor(popover: &tauri::WebviewWindow) {
    let Ok(Some(monitor)) = popover.current_monitor() else {
        return;
    };
    let layout = compute_monitor_layout(&monitor, POPOVER_LOGICAL_WIDTH, POPOVER_LOGICAL_HEIGHT);
    let win_w = layout.win_w as i32;
    let win_h = layout.win_h as i32;
    let _ = popover.set_size(PhysicalSize::new(layout.win_w, layout.win_h));
    if let Ok(pos) = popover.outer_position() {
        let x = pos.x.clamp(
            layout.wa_left + layout.margin,
            (layout.wa_right - win_w - layout.margin).max(layout.wa_left + layout.margin),
        );
        let y = pos.y.clamp(
            layout.wa_top + layout.margin,
            (layout.wa_bottom - win_h - layout.margin).max(layout.wa_top + layout.margin),
        );
        let _ = popover.set_position(PhysicalPosition::new(x, y));
    }
}

fn apply_widget_settings(app: &AppHandle, settings: &AppSettings) {
    let Some(widget) = app.get_webview_window("widget") else {
        return;
    };
    let state = app.state::<Arc<AppRuntimeState>>();
    state.applying_widget.store(true, Ordering::SeqCst);

    if settings.widget_mode == WidgetMode::Off {
        let _ = widget.set_ignore_cursor_events(false);
        let _ = widget.hide();
        state.applying_widget.store(false, Ordering::SeqCst);
        return;
    }

    let (logical_w, logical_h) = match settings.widget_mode {
        WidgetMode::Desktop => (WIDGET_DESKTOP_LOGICAL_WIDTH, WIDGET_DESKTOP_LOGICAL_HEIGHT),
        WidgetMode::Deck => (WIDGET_DECK_LOGICAL_WIDTH, WIDGET_DECK_LOGICAL_HEIGHT),
        WidgetMode::Capsule => (WIDGET_CAPSULE_LOGICAL_WIDTH, WIDGET_CAPSULE_LOGICAL_HEIGHT),
        WidgetMode::Off => unreachable!(),
    };

    let monitors = app.available_monitors().unwrap_or_default();
    let saved_pos = settings.widget_x.zip(settings.widget_y);
    let saved_monitor = saved_pos.and_then(|(sx, sy)| {
        monitors
            .iter()
            .find(|m| monitor_contains_point(m, sx + 20, sy + 20))
            .cloned()
    });
    let has_valid_saved = saved_monitor.is_some();

    let target_monitor = saved_monitor.or_else(|| app.primary_monitor().ok().flatten());

    if let Some(monitor) = target_monitor {
        let layout = compute_monitor_layout(&monitor, logical_w, logical_h);
        let win_w = layout.win_w as i32;
        let win_h = layout.win_h as i32;

        let (x, y) = if let (true, Some((sx, sy))) = (has_valid_saved, saved_pos) {
            (
                sx.clamp(
                    layout.wa_left + layout.margin,
                    (layout.wa_right - win_w - layout.margin).max(layout.wa_left + layout.margin),
                ),
                sy.clamp(
                    layout.wa_top + layout.margin,
                    (layout.wa_bottom - win_h - layout.margin).max(layout.wa_top + layout.margin),
                ),
            )
        } else {
            match settings.widget_mode {
                WidgetMode::Desktop => (
                    (layout.wa_right - win_w - layout.margin).max(layout.wa_left + layout.margin),
                    layout.wa_top + layout.margin,
                ),
                WidgetMode::Deck | WidgetMode::Capsule => (
                    (layout.wa_right - win_w - layout.margin).max(layout.wa_left + layout.margin),
                    (layout.wa_bottom - win_h - layout.margin).max(layout.wa_top + layout.margin),
                ),
                WidgetMode::Off => (layout.wa_left + layout.margin, layout.wa_top + layout.margin),
            }
        };

        let _ = widget.set_position(PhysicalPosition::new(x, y));
        let _ = widget.set_size(PhysicalSize::new(layout.win_w, layout.win_h));
        let _ = widget.set_position(PhysicalPosition::new(x, y));
    }

    match settings.widget_mode {
        WidgetMode::Desktop => {
            let _ = widget.set_always_on_top(false);
            let _ = widget.set_always_on_bottom(true);
        }
        WidgetMode::Deck | WidgetMode::Capsule => {
            let _ = widget.set_always_on_bottom(false);
            let _ = widget.set_always_on_top(true);
        }
        WidgetMode::Off => {}
    }

    let _ = widget.set_ignore_cursor_events(settings.widget_click_through);
    let _ = widget.show();

    // Re-assert bottom Z-order and exact size after show() so WebView2 repaints cleanly
    if settings.widget_mode == WidgetMode::Desktop {
        let _ = widget.set_always_on_bottom(true);
    }

    state.applying_widget.store(false, Ordering::SeqCst);
}

fn update_widget_settings_from_tray(
    app: &AppHandle,
    mutate: impl FnOnce(&mut AppSettings) + Send + 'static,
) {
    let app_handle = app.clone();
    let state = app.state::<Arc<AppRuntimeState>>().inner().clone();
    tauri::async_runtime::spawn(async move {
        let mut settings = state.settings.write().await;
        mutate(&mut settings);
        let updated = settings.clone();
        drop(settings);

        let _ = state.storage.save_settings(&updated);
        apply_widget_settings(&app_handle, &updated);

        let providers = state.snapshot_ordered().await;
        let payload = state.build_payload(providers, updated);
        let _ = app_handle.emit("usage:updated", &payload);
    });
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

    // Position first to avoid a wrong-spot flash, then show, then re-apply DPI size & position
    // while visible so Windows WebView2 always commits its compositor surface.
    position_popover_near_tray(app, rect);
    let _ = popover.show();
    position_popover_near_tray(app, rect);
    let _ = popover.set_focus();
}

#[tauri::command]
async fn get_app_state(state: State<'_, Arc<AppRuntimeState>>) -> Result<AppStatePayload, String> {
    let providers = state.snapshot_ordered().await;
    let settings = state.settings.read().await.clone();
    Ok(state.build_payload(providers, settings))
}

#[tauri::command]
async fn refresh_all_providers(
    app: AppHandle,
    state: State<'_, Arc<AppRuntimeState>>,
) -> Result<AppStatePayload, String> {
    let providers = poll_all_providers(state.inner().clone(), &app, true, None).await;
    let settings = state.settings.read().await.clone();
    Ok(state.build_payload(providers, settings))
}

#[tauri::command]
async fn refresh_provider(
    app: AppHandle,
    state: State<'_, Arc<AppRuntimeState>>,
    provider_id: ProviderId,
) -> Result<AppStatePayload, String> {
    let providers = poll_all_providers(state.inner().clone(), &app, true, Some(provider_id)).await;
    let settings = state.settings.read().await.clone();
    Ok(state.build_payload(providers, settings))
}

/// Registers or removes TokenPulse as a login item so it matches the setting.
fn apply_launch_at_login(app: &AppHandle, enabled: bool) -> Result<(), String> {
    use tauri_plugin_autostart::ManagerExt;
    let launcher = app.autolaunch();
    let current = launcher.is_enabled().map_err(|e| e.to_string())?;
    if enabled && !current {
        launcher.enable().map_err(|e| e.to_string())?;
    } else if !enabled && current {
        launcher.disable().map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
async fn save_settings(
    app: AppHandle,
    state: State<'_, Arc<AppRuntimeState>>,
    mut settings: AppSettings,
) -> Result<AppSettings, String> {
    settings.widget_opacity = settings.widget_opacity.clamp(30, 100);
    let prev = state.settings.read().await.clone();
    if prev.launch_at_login != settings.launch_at_login {
        apply_launch_at_login(&app, settings.launch_at_login)
            .map_err(|e| format!("Could not change launch at login: {e}"))?;
    }
    state.storage.save_settings(&settings)?;
    *state.settings.write().await = settings.clone();
    if prev.poll_interval_seconds != settings.poll_interval_seconds {
        state.poll_interval_changed.notify_one();
    }

    let needs_window_update = prev.widget_mode != settings.widget_mode
        || prev.widget_click_through != settings.widget_click_through
        || prev.widget_x != settings.widget_x
        || prev.widget_y != settings.widget_y
        || (settings.widget_mode != WidgetMode::Off
            && app
                .get_webview_window("widget")
                .map(|w| !w.is_visible().unwrap_or(false))
                .unwrap_or(false));

    if needs_window_update {
        apply_widget_settings(&app, &settings);
    }

    let providers = state.snapshot_ordered().await;
    let payload = state.build_payload(providers, settings.clone());
    let _ = app.emit("usage:updated", &payload);
    Ok(settings)
}

#[tauri::command]
fn set_popover_pinned(state: State<'_, Arc<AppRuntimeState>>, pinned: bool) -> bool {
    let mut guard = state.popover_pinned.lock().unwrap();
    *guard = pinned;
    *guard
}

/// Shows the dashboard. `tab` comes from the popover or widget, which live in other
/// windows, so it is forwarded as an event the dashboard window listens for.
#[tauri::command]
fn open_dashboard(app: AppHandle, tab: Option<String>) {
    show_dashboard_window(&app);
    if let Some(tab) = tab {
        let _ = app.emit_to("dashboard", "dashboard:navigate", tab);
    }
}

fn redact_segment_after_marker(input: &str, marker: &str, sep: char) -> String {
    let mut out = String::with_capacity(input.len());
    let mut rest = input;
    while let Some(idx) = rest.find(marker) {
        let prefix_end = idx + marker.len();
        out.push_str(&rest[..prefix_end]);
        let after = &rest[prefix_end..];
        if let Some(sep_idx) = after.find(sep) {
            out.push_str("<user>");
            rest = &after[sep_idx..];
        } else {
            out.push_str("<user>");
            rest = "";
            break;
        }
    }
    out.push_str(rest);
    out
}

fn redact_user_path(path: &str) -> String {
    let s = redact_segment_after_marker(path, r"\Users\", '\\');
    let s = redact_segment_after_marker(&s, r"\home\", '\\');
    redact_segment_after_marker(&s, "/home/", '/')
}

/// Replaces anything shaped like `local@domain.tld` with `<email>`.
fn redact_emails(input: &str) -> String {
    let is_local = |c: char| c.is_ascii_alphanumeric() || "._%+-".contains(c);
    let is_domain = |c: char| c.is_ascii_alphanumeric() || ".-".contains(c);
    let chars: Vec<char> = input.chars().collect();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '@' {
            let mut start = i;
            while start > 0 && is_local(chars[start - 1]) {
                start -= 1;
            }
            let mut end = i + 1;
            while end < chars.len() && is_domain(chars[end]) {
                end += 1;
            }
            let domain: String = chars[i + 1..end].iter().collect();
            let domain = domain.trim_end_matches('.');
            if start < i && domain.contains('.') {
                // Drop the local part already copied, then emit the placeholder.
                for _ in start..i {
                    out.pop();
                }
                out.push_str("<email>");
                i += 1 + domain.chars().count();
                continue;
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

/// Redacts user names in paths and any email addresses in free text.
fn redact_text(input: &str) -> String {
    redact_emails(&redact_user_path(input))
}

fn redact_source_id(id: &str) -> String {
    if let Some((prefix, _user)) = id.rsplit_once(':') {
        if prefix.contains(":wsl:") {
            return format!("{prefix}:<user>");
        }
    }
    id.to_string()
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
            p.last_error = p.last_error.as_deref().map(redact_text);
            p.source_label = redact_text(&p.source_label);
            for src in &mut p.discovered_sources {
                src.id = redact_source_id(&src.id);
                src.path_or_endpoint = redact_user_path(&src.path_or_endpoint);
                src.label = redact_text(&src.label);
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

#[cfg(test)]
mod diagnostics_tests {
    use super::*;

    #[test]
    fn redacts_windows_wsl_and_linux_usernames() {
        assert_eq!(
            redact_user_path(r"C:\Users\alice\.codex\auth.json"),
            r"C:\Users\<user>\.codex\auth.json"
        );
        assert_eq!(
            redact_user_path(r"\\wsl.localhost\Ubuntu\home\bob\.claude\.credentials.json"),
            r"\\wsl.localhost\Ubuntu\home\<user>\.claude\.credentials.json"
        );
        assert_eq!(
            redact_user_path("/home/charlie/.local/bin/agy"),
            "/home/<user>/.local/bin/agy"
        );
        assert_eq!(
            redact_source_id("antigravity:agy:wsl:Ubuntu:charlie"),
            "antigravity:agy:wsl:Ubuntu:<user>"
        );
    }

    #[test]
    fn redacts_spawn_errors_and_emails_in_free_text() {
        assert_eq!(
            redact_text(r"Failed to spawn C:\Users\alice\AppData\Local\agy\bin\agy.exe: not found"),
            r"Failed to spawn C:\Users\<user>\AppData\Local\agy\bin\agy.exe: not found"
        );
        assert_eq!(
            redact_text("signed in as dana.lee+work@example.co.uk. Retry later"),
            "signed in as <email>. Retry later"
        );
        assert_eq!(redact_text("no email @ here"), "no email @ here");
    }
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
            let settings = storage.load_settings();
            let initial_settings = settings.clone();
            let (refresh_tx, _) = watch::channel(0u64);

            let http_client = reqwest::Client::builder()
                .timeout(Duration::from_secs(10))
                .build()
                .expect("failed to build reqwest client");

            let mut backdrop_mode = "solid".to_string();

            #[cfg(target_os = "windows")]
            {
                // Popover and Widget render their own rounded transparent surfaces directly;
                // only apply native Mica/Acrylic backdrop to the full Dashboard window.
                if let Some(dashboard) = app.get_webview_window("dashboard") {
                    let effects = EffectsBuilder::new()
                        .effect(Effect::Mica)
                        .effect(Effect::Acrylic)
                        .state(EffectState::Active)
                        .build();
                    if dashboard.set_effects(effects).is_ok() {
                        backdrop_mode = "mica".to_string();
                    }
                }
            }

            let runtime_state = Arc::new(AppRuntimeState {
                storage,
                providers: RwLock::new(provider_map),
                settings: RwLock::new(settings),
                backoffs: Mutex::new(HashMap::new()),
                popover_pinned: Mutex::new(false),
                last_popover_hidden: Mutex::new(None),
                applying_widget: AtomicBool::new(false),
                widget_drag_gen: AtomicU64::new(0),
                backdrop_mode,
                refresh_tx,
                http_client,
                low_quota_alerted: Mutex::new(HashSet::new()),
                poll_lock: tokio::sync::Mutex::new(()),
                poll_interval_changed: tokio::sync::Notify::new(),
            });
            app.manage(runtime_state.clone());

            // Wire popover hide-on-blur + live DPI re-clamping on monitor change
            if let Some(popover) = app.get_webview_window("popover") {
                let state_for_blur = runtime_state.clone();
                let pop_clone = popover.clone();
                popover.on_window_event(move |event| match event {
                    WindowEvent::Focused(false) => {
                        if !*state_for_blur.popover_pinned.lock().unwrap() {
                            *state_for_blur.last_popover_hidden.lock().unwrap() =
                                Some(Instant::now());
                            let _ = pop_clone.hide();
                        }
                    }
                    WindowEvent::ScaleFactorChanged { .. } => {
                        clamp_popover_for_current_monitor(&pop_clone);
                    }
                    _ => {}
                });
            }

            // Wire desktop widget drag persistence + monitor-unplug DPI rescue
            if let Some(widget) = app.get_webview_window("widget") {
                let state_for_widget = runtime_state.clone();
                let app_for_widget = app.handle().clone();
                let widget_clone = widget.clone();
                widget.on_window_event(move |event| match event {
                    WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        let _ = widget_clone.hide();
                    }
                    WindowEvent::Moved(pos) => {
                        if state_for_widget.applying_widget.load(Ordering::SeqCst)
                            || !widget_clone.is_visible().unwrap_or(false)
                        {
                            return;
                        }
                        let gen = state_for_widget
                            .widget_drag_gen
                            .fetch_add(1, Ordering::SeqCst)
                            + 1;
                        let st = state_for_widget.clone();
                        let x = pos.x;
                        let y = pos.y;
                        tauri::async_runtime::spawn(async move {
                            tokio::time::sleep(Duration::from_millis(450)).await;
                            if st.widget_drag_gen.load(Ordering::SeqCst) != gen {
                                return;
                            }
                            let mut guard = st.settings.write().await;
                            if guard.widget_x == Some(x) && guard.widget_y == Some(y) {
                                return;
                            }
                            guard.widget_x = Some(x);
                            guard.widget_y = Some(y);
                            let cloned = guard.clone();
                            drop(guard);
                            let _ = st.storage.save_settings(&cloned);
                        });
                    }
                    WindowEvent::ScaleFactorChanged { .. } => {
                        let st = state_for_widget.clone();
                        let handle = app_for_widget.clone();
                        tauri::async_runtime::spawn(async move {
                            let cfg = st.settings.read().await.clone();
                            apply_widget_settings(&handle, &cfg);
                        });
                    }
                    _ => {}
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

            // Keep the OS login item in step with the saved setting.
            let _ = apply_launch_at_login(app.handle(), initial_settings.launch_at_login);

            // Apply initial desktop widget / floating pill state
            apply_widget_settings(app.handle(), &initial_settings);

            // Build native Windows system tray icon & context menu
            let open_dash = MenuItemBuilder::with_id("open_dashboard", "Open Dashboard").build(app)?;
            let widget_desktop =
                MenuItemBuilder::with_id("widget_desktop", "Widget: Desktop HUD (Wallpaper)")
                    .build(app)?;
            let widget_deck =
                MenuItemBuilder::with_id("widget_deck", "Widget: Dual-Bar Deck (Top)")
                    .build(app)?;
            let widget_capsule =
                MenuItemBuilder::with_id("widget_capsule", "Widget: Micro Capsule (Mini)")
                    .build(app)?;
            let widget_off =
                MenuItemBuilder::with_id("widget_off", "Hide Desktop Widget").build(app)?;
            let widget_lock = MenuItemBuilder::with_id(
                "widget_toggle_lock",
                "Toggle Widget Position Lock",
            )
            .build(app)?;
            let widget_ghost = MenuItemBuilder::with_id(
                "widget_toggle_click_through",
                "Toggle Widget Click-Through (Ghost)",
            )
            .build(app)?;
            let widget_reset =
                MenuItemBuilder::with_id("widget_reset_pos", "Reset Widget Position").build(app)?;
            let refresh_now =
                MenuItemBuilder::with_id("refresh_now", "Refresh Quotas").build(app)?;
            let quit = MenuItemBuilder::with_id("quit", "Quit TokenPulse").build(app)?;
            let menu = MenuBuilder::new(app)
                .items(&[&open_dash, &refresh_now])
                .separator()
                .items(&[
                    &widget_desktop,
                    &widget_deck,
                    &widget_capsule,
                    &widget_off,
                    &widget_lock,
                    &widget_ghost,
                    &widget_reset,
                ])
                .separator()
                .item(&quit)
                .build()?;

            let mut tray_builder = TrayIconBuilder::with_id("main-tray")
                .tooltip(format_tray_tooltip(&cached))
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "open_dashboard" => show_dashboard_window(app),
                    "widget_desktop" => update_widget_settings_from_tray(app, |s| {
                        s.widget_mode = WidgetMode::Desktop;
                        s.widget_click_through = false;
                    }),
                    "widget_deck" => update_widget_settings_from_tray(app, |s| {
                        s.widget_mode = WidgetMode::Deck;
                        s.widget_click_through = false;
                    }),
                    "widget_capsule" => update_widget_settings_from_tray(app, |s| {
                        s.widget_mode = WidgetMode::Capsule;
                        s.widget_click_through = false;
                    }),
                    "widget_off" => update_widget_settings_from_tray(app, |s| {
                        s.widget_mode = WidgetMode::Off;
                        s.widget_click_through = false;
                    }),
                    "widget_toggle_lock" => update_widget_settings_from_tray(app, |s| {
                        s.widget_locked = !s.widget_locked;
                    }),
                    "widget_toggle_click_through" => update_widget_settings_from_tray(app, |s| {
                        s.widget_click_through = !s.widget_click_through;
                    }),
                    "widget_reset_pos" => update_widget_settings_from_tray(app, |s| {
                        s.widget_x = None;
                        s.widget_y = None;
                        s.widget_locked = false;
                        s.widget_click_through = false;
                    }),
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
            refresh_provider,
            save_settings,
            set_popover_pinned,
            open_dashboard,
            get_sanitized_diagnostics
        ])
        .run(tauri::generate_context!())
        .expect("error while running TokenPulse");
}
