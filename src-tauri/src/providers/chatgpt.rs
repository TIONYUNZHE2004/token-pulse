use crate::models::{
    DiscoveredSource, ProviderId, ProviderQuotaSnapshot, ProviderStatus, QuotaGroup, QuotaWindow,
    SourceEnvironment,
};
use crate::providers::{parse_retry_after, DiscoveryContext, ProviderAdapter, ProviderError};
use crate::wsl::run_local_silent;
use async_trait::async_trait;
use chrono::{DateTime, Utc};
use serde::Deserialize;
use std::path::Path;

const WHAM_USAGE_URL: &str = "https://chatgpt.com/backend-api/wham/usage";
const FIVE_HOURS_SECS: u64 = 5 * 3600;
const SEVEN_DAYS_SECS: u64 = 7 * 24 * 3600;

pub struct ChatGptCodexAdapter;

#[derive(Debug, Deserialize)]
struct CodexAuthFile {
    tokens: Option<CodexTokens>,
    access_token: Option<String>,
    account_id: Option<String>,
}

#[derive(Debug, Deserialize)]
struct CodexTokens {
    access_token: Option<String>,
    account_id: Option<String>,
}

#[derive(Debug, Deserialize)]
struct WhamUsageResponse {
    email: Option<String>,
    plan_type: Option<String>,
    rate_limit: Option<WhamRateLimit>,
}

#[derive(Debug, Deserialize)]
struct WhamRateLimit {
    primary_window: Option<WhamWindow>,
    secondary_window: Option<WhamWindow>,
}

#[derive(Debug, Deserialize)]
struct WhamWindow {
    used_percent: f64,
    limit_window_seconds: Option<u64>,
    reset_after_seconds: Option<u64>,
    reset_at: Option<i64>,
}

// --- Official `codex app-server --listen stdio://` JSON-RPC response ---

#[derive(Debug, Deserialize)]
struct CodexRpcEnvelope {
    id: Option<u64>,
    result: Option<CodexRpcResult>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CodexRpcResult {
    rate_limits: Option<CodexRpcRateLimits>,
}

#[derive(Debug, Deserialize)]
struct CodexRpcRateLimits {
    primary: Option<CodexRpcSlot>,
    secondary: Option<CodexRpcSlot>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CodexRpcSlot {
    window_duration_mins: Option<u64>,
    used_percent: f64,
    resets_at: Option<f64>,
}

fn read_codex_auth(path: &Path) -> Option<(String, Option<String>)> {
    let raw = std::fs::read_to_string(path).ok()?;
    let parsed: CodexAuthFile = serde_json::from_str(&raw).ok()?;
    if let Some(tokens) = parsed.tokens {
        if let Some(access) = tokens.access_token {
            return Some((access, tokens.account_id.or(parsed.account_id)));
        }
    }
    parsed.access_token.map(|t| (t, parsed.account_id))
}

fn format_plan_badge(plan_type: Option<&str>) -> String {
    match plan_type.map(|s| s.to_ascii_lowercase()).as_deref() {
        Some("team") | Some("business") => "Business Team".to_string(),
        Some("enterprise") => "Enterprise".to_string(),
        Some("pro") => "Pro".to_string(),
        Some("plus") => "Plus".to_string(),
        Some("free") => "Free".to_string(),
        _ => "Codex".to_string(),
    }
}

fn to_quota_window(w: &WhamWindow, id: &str, label: &str, default_secs: u64) -> QuotaWindow {
    let resets_at = w
        .reset_at
        .and_then(|ts| DateTime::<Utc>::from_timestamp(ts, 0))
        .map(|dt| dt.to_rfc3339());
    QuotaWindow {
        id: id.to_string(),
        label: label.to_string(),
        remaining_percent: (100.0 - w.used_percent).clamp(0.0, 100.0),
        window_seconds: w.limit_window_seconds.unwrap_or(default_secs),
        resets_at,
        reset_in_seconds: w.reset_after_seconds,
    }
}

pub fn parse_wham_usage_json(
    body: &str,
    source: &DiscoveredSource,
    all_sources: Vec<DiscoveredSource>,
    http_status: u16,
) -> Result<ProviderQuotaSnapshot, ProviderError> {
    let payload: WhamUsageResponse =
        serde_json::from_str(body).map_err(|e| ProviderError::Parse(e.to_string()))?;
    let now = Utc::now();

    let mut five_hour_window: Option<QuotaWindow> = None;
    let mut weekly_window: Option<QuotaWindow> = None;

    if let Some(rl) = &payload.rate_limit {
        let candidates: Vec<&WhamWindow> = [rl.primary_window.as_ref(), rl.secondary_window.as_ref()]
            .into_iter()
            .flatten()
            .collect();

        for win in candidates {
            let secs = win.limit_window_seconds.unwrap_or(0);
            if secs > 0 && secs <= 86_400 {
                five_hour_window = Some(to_quota_window(
                    win,
                    "chatgpt_5h",
                    "5-Hour Limit Remaining",
                    FIVE_HOURS_SECS,
                ));
            } else if secs > 86_400 {
                weekly_window = Some(to_quota_window(
                    win,
                    "chatgpt_weekly",
                    "Weekly Limit Remaining",
                    SEVEN_DAYS_SECS,
                ));
            } else if five_hour_window.is_none() {
                five_hour_window = Some(to_quota_window(
                    win,
                    "chatgpt_5h",
                    "5-Hour Limit Remaining",
                    FIVE_HOURS_SECS,
                ));
            } else {
                weekly_window = Some(to_quota_window(
                    win,
                    "chatgpt_weekly",
                    "Weekly Limit Remaining",
                    SEVEN_DAYS_SECS,
                ));
            }
        }
    }

    let groups = if weekly_window.is_some() || five_hour_window.is_some() {
        vec![QuotaGroup {
            id: "chatgpt-plan".to_string(),
            title: "ChatGPT Plan".to_string(),
            weekly_window,
            five_hour_window,
        }]
    } else {
        Vec::new()
    };

    Ok(ProviderQuotaSnapshot {
        provider_id: ProviderId::Chatgpt,
        display_name: "ChatGPT".to_string(),
        plan_badge: format_plan_badge(payload.plan_type.as_deref()),
        status: ProviderStatus::Connected,
        source_env: source.environment.clone(),
        source_label: source.label.clone(),
        account_label: payload.email.or_else(|| source.account_hint.clone()),
        groups,
        last_synced_at: Some(now.to_rfc3339()),
        stale: false,
        last_error: None,
        http_status: Some(http_status),
        discovered_sources: all_sources,
    })
}

/// Parses newline-delimited JSON-RPC stdout from `codex app-server --listen stdio://`.
pub fn parse_codex_app_server_stdout(
    stdout: &str,
    source: &DiscoveredSource,
    all_sources: Vec<DiscoveredSource>,
) -> Result<ProviderQuotaSnapshot, ProviderError> {
    let now = Utc::now();
    let mut limits: Option<CodexRpcRateLimits> = None;

    for line in stdout.lines() {
        if let Ok(env) = serde_json::from_str::<CodexRpcEnvelope>(line.trim()) {
            if env.id == Some(2) {
                if let Some(rl) = env.result.and_then(|r| r.rate_limits) {
                    limits = Some(rl);
                    break;
                }
            }
        }
    }

    let rl = limits.ok_or_else(|| {
        ProviderError::Parse("codex app-server did not return account/rateLimits/read result".into())
    })?;

    let mut five_hour_window: Option<QuotaWindow> = None;
    let mut weekly_window: Option<QuotaWindow> = None;

    for slot in [rl.primary.as_ref(), rl.secondary.as_ref()]
        .into_iter()
        .flatten()
    {
        let secs = slot.window_duration_mins.unwrap_or(300) * 60;
        let resets_at = slot
            .resets_at
            .and_then(|ts| DateTime::<Utc>::from_timestamp(ts as i64, 0))
            .map(|dt| dt.to_rfc3339());
        let reset_in_seconds = slot.resets_at.map(|ts| {
            let diff = (ts as i64) - now.timestamp();
            diff.max(0) as u64
        });

        let win = QuotaWindow {
            id: if secs <= 86_400 { "chatgpt_5h".into() } else { "chatgpt_weekly".into() },
            label: if secs <= 86_400 {
                "5-Hour Limit Remaining".into()
            } else {
                "Weekly Limit Remaining".into()
            },
            remaining_percent: (100.0 - slot.used_percent).clamp(0.0, 100.0),
            window_seconds: secs,
            resets_at,
            reset_in_seconds,
        };

        if secs <= 86_400 {
            five_hour_window = Some(win);
        } else {
            weekly_window = Some(win);
        }
    }

    Ok(ProviderQuotaSnapshot {
        provider_id: ProviderId::Chatgpt,
        display_name: "ChatGPT".to_string(),
        // The app-server rate-limit reply carries no plan type, so use the neutral default badge.
        plan_badge: ProviderId::Chatgpt.default_plan_badge().to_string(),
        status: ProviderStatus::Connected,
        source_env: source.environment.clone(),
        source_label: source.label.clone(),
        account_label: source.account_hint.clone(),
        groups: vec![QuotaGroup {
            id: "chatgpt-plan".to_string(),
            title: "ChatGPT Plan".to_string(),
            weekly_window,
            five_hour_window,
        }],
        last_synced_at: Some(now.to_rfc3339()),
        stale: false,
        last_error: None,
        http_status: Some(200),
        discovered_sources: all_sources,
    })
}

#[async_trait]
impl ProviderAdapter for ChatGptCodexAdapter {
    fn id(&self) -> ProviderId {
        ProviderId::Chatgpt
    }

    async fn discover_sources(&self, ctx: &DiscoveryContext) -> Vec<DiscoveredSource> {
        let mut sources = Vec::new();

        if let Ok(custom_path) = std::env::var("TOKENPULSE_CODEX_AUTH") {
            let path = Path::new(&custom_path);
            if path.exists() {
                let account = read_codex_auth(path).and_then(|(_, acc)| acc);
                sources.push(DiscoveredSource {
                    id: "chatgpt:custom_env".to_string(),
                    provider_id: ProviderId::Chatgpt,
                    environment: ctx.native_env(),
                    distro: None,
                    label: "Custom · Codex Auth".to_string(),
                    path_or_endpoint: custom_path,
                    account_hint: account,
                    active: false,
                });
            }
        }

        if let Ok(codex_home) = std::env::var("CODEX_HOME") {
            let auth_path = Path::new(&codex_home).join("auth.json");
            if auth_path.exists() {
                sources.push(DiscoveredSource {
                    id: "chatgpt:codex_home".to_string(),
                    provider_id: ProviderId::Chatgpt,
                    environment: ctx.native_env(),
                    distro: None,
                    label: "CODEX_HOME · Codex CLI".to_string(),
                    path_or_endpoint: auth_path.to_string_lossy().to_string(),
                    account_hint: None,
                    active: false,
                });
            }
        }

        if let Some(home) = &ctx.native_home {
            let auth_path = home.join(".codex").join("auth.json");
            if auth_path.exists() {
                let account = read_codex_auth(&auth_path).and_then(|(_, acc)| acc);
                sources.push(DiscoveredSource {
                    id: "chatgpt:native".to_string(),
                    provider_id: ProviderId::Chatgpt,
                    environment: ctx.native_env(),
                    distro: None,
                    label: if cfg!(target_os = "windows") {
                        "Win11 · Codex CLI".to_string()
                    } else {
                        "Local · Codex CLI".to_string()
                    },
                    path_or_endpoint: auth_path.to_string_lossy().to_string(),
                    account_hint: account,
                    active: false,
                });
            }
        }

        for wsl in &ctx.wsl_homes {
            let auth_path = wsl.path.join(".codex").join("auth.json");
            if auth_path.exists() {
                let account = read_codex_auth(&auth_path).and_then(|(_, acc)| acc);
                sources.push(DiscoveredSource {
                    id: format!("chatgpt:wsl:{}:{}", wsl.distro, wsl.username),
                    provider_id: ProviderId::Chatgpt,
                    environment: SourceEnvironment::Wsl2,
                    distro: Some(wsl.distro.clone()),
                    label: format!("WSL2 ({}) · Codex CLI", wsl.distro),
                    path_or_endpoint: auth_path.to_string_lossy().to_string(),
                    account_hint: account,
                    active: false,
                });
            }
        }

        // Official Codex app-server RPC fallback (works even when tokens live in Windows Credential Manager!)
        sources.push(DiscoveredSource {
            id: "chatgpt:codex_app_server".to_string(),
            provider_id: ProviderId::Chatgpt,
            environment: ctx.native_env(),
            distro: None,
            label: "Codex App-Server RPC (Keyring-safe)".to_string(),
            path_or_endpoint: "rpc:codex-app-server".to_string(),
            account_hint: None,
            active: false,
        });

        sources
    }

    async fn fetch_quota(
        &self,
        ctx: &DiscoveryContext,
        source: &DiscoveredSource,
        all_sources: Vec<DiscoveredSource>,
    ) -> Result<ProviderQuotaSnapshot, ProviderError> {
        if source.path_or_endpoint == "rpc:codex-app-server" {
            let payload = concat!(
                r#"{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"clientInfo":{"name":"tokenpulse","version":"0.1.0"}}}"#,
                "\n",
                r#"{"jsonrpc":"2.0","id":2,"method":"account/rateLimits/read"}"#,
                "\n"
            );
            let stdout = run_local_silent(
                "codex",
                &["app-server", "--listen", "stdio://"],
                Some(payload),
                8,
            )
            .await
            .map_err(|e| {
                ProviderError::NotConfigured(format!(
                    "Codex CLI not available or not signed in ({e})"
                ))
            })?;
            return parse_codex_app_server_stdout(&stdout, source, all_sources);
        }

        let (access_token, account_id) = read_codex_auth(Path::new(&source.path_or_endpoint))
            .ok_or_else(|| {
                ProviderError::AuthExpired("Unable to read Codex auth.json".to_string())
            })?;

        let mut req = ctx
            .http_client
            .get(WHAM_USAGE_URL)
            .header("Authorization", format!("Bearer {access_token}"))
            .header("Accept", "application/json");

        if let Some(acc) = &account_id {
            req = req.header("ChatGPT-Account-Id", acc);
        }

        let resp = req
            .send()
            .await
            .map_err(|e| ProviderError::Network(e.to_string()))?;

        let status = resp.status();
        let retry_after = parse_retry_after(resp.headers());

        if status.as_u16() == 401 || status.as_u16() == 403 {
            return Err(ProviderError::AuthExpired(
                "ChatGPT/Codex session expired — run `codex login` to refresh".to_string(),
            ));
        }
        if status.as_u16() == 429 {
            return Err(ProviderError::RateLimited {
                retry_after_secs: retry_after,
                message: "OpenAI usage endpoint rate limited (429)".to_string(),
            });
        }
        if !status.is_success() {
            return Err(ProviderError::Network(format!(
                "OpenAI usage endpoint returned HTTP {}",
                status.as_u16()
            )));
        }

        let body = resp
            .text()
            .await
            .map_err(|e| ProviderError::Network(e.to_string()))?;

        parse_wham_usage_json(&body, source, all_sources, status.as_u16())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_codex_app_server_rate_limits() {
        let stdout = r#"{"jsonrpc":"2.0","id":1,"result":{"ok":true}}
{"jsonrpc":"2.0","id":2,"result":{"rateLimits":{"primary":{"windowDurationMins":300,"usedPercent":0.0,"resetsAt":1796600000.0},"secondary":{"windowDurationMins":10080,"usedPercent":14.0,"resetsAt":1796900000.0}}}}"#;
        let src = DiscoveredSource {
            id: "chatgpt:codex_app_server".into(),
            provider_id: ProviderId::Chatgpt,
            environment: SourceEnvironment::WindowsNative,
            distro: None,
            label: "Codex App-Server RPC".into(),
            path_or_endpoint: "rpc:codex-app-server".into(),
            account_hint: None,
            active: true,
        };
        let snap = parse_codex_app_server_stdout(stdout, &src, vec![src.clone()])
            .expect("should parse codex app-server jsonrpc");
        let g = &snap.groups[0];
        assert!((g.five_hour_window.as_ref().unwrap().remaining_percent - 100.0).abs() < 0.01);
        assert!((g.weekly_window.as_ref().unwrap().remaining_percent - 86.0).abs() < 0.01);
    }
}
