use crate::models::{
    seconds_until_iso, DiscoveredSource, ProviderId, ProviderQuotaSnapshot, ProviderStatus,
    QuotaGroup, QuotaWindow, SourceEnvironment,
};
use crate::providers::{DiscoveryContext, ProviderAdapter, ProviderError};
use crate::wsl::{run_local_silent, run_wsl_exec_as_user};
use async_trait::async_trait;
use chrono::{DateTime, Utc};
use serde::Deserialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

const FIVE_HOURS_SECS: u64 = 5 * 3600;
const SEVEN_DAYS_SECS: u64 = 7 * 24 * 3600;
const AGY_TIMEOUT_SECS: u64 = 22;

pub struct GoogleGeminiAdapter;

#[derive(Debug, Deserialize)]
struct AgyUsageEnvelope {
    #[serde(default)]
    status: Option<String>,
    #[serde(default)]
    error: Option<String>,
    #[serde(default)]
    response: Option<String>,
    #[serde(default)]
    command: Option<AgyUsageCommand>,
    #[serde(default)]
    groups: Option<Vec<AgyUsageGroup>>,
}

#[derive(Debug, Deserialize)]
struct AgyUsageCommand {
    #[serde(default)]
    data: Option<AgyUsageData>,
}

#[derive(Debug, Deserialize)]
struct AgyUsageData {
    #[serde(default)]
    groups: Vec<AgyUsageGroup>,
}

#[derive(Debug, Deserialize)]
struct AgyUsageGroup {
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    buckets: Vec<AgyUsageBucket>,
}

#[derive(Debug, Deserialize)]
struct AgyUsageBucket {
    #[serde(default)]
    id: Option<String>,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    window: Option<String>,
    #[serde(default, alias = "remainingFraction")]
    remaining_fraction: Option<f64>,
    #[serde(default, alias = "resetTime")]
    reset_time: Option<String>,
}

fn normalize_reset_time(raw: Option<&str>) -> Option<String> {
    let trimmed = raw?.trim();
    if trimmed.is_empty() {
        return None;
    }
    let dt = DateTime::parse_from_rfc3339(trimmed).ok()?;
    // `agy usage --json` emits 1970-01-01T00:00:00Z when a rolling window is untouched (100% left).
    if dt.timestamp() <= 0 {
        return None;
    }
    Some(trimmed.to_string())
}

fn extract_json_payload(raw: &str) -> &str {
    let trimmed = raw.trim();
    if trimmed.starts_with('{') && trimmed.ends_with('}') {
        return trimmed;
    }
    for line in trimmed.lines().rev() {
        let candidate = line.trim();
        if candidate.starts_with('{') && candidate.ends_with('}') {
            return candidate;
        }
    }
    if let (Some(start), Some(end)) = (trimmed.find('{'), trimmed.rfind('}')) {
        if start < end {
            return &trimmed[start..=end];
        }
    }
    trimmed
}

fn classify_group(raw_name: &str, index: usize) -> (String, String) {
    let lower = raw_name.to_ascii_lowercase();
    if lower.contains("claude") || lower.contains("gpt") || lower.contains("3p") {
        ("ag-claude-gpt".to_string(), "Claude & GPT Models".to_string())
    } else if lower.contains("gemini") {
        ("ag-gemini".to_string(), "Gemini Models".to_string())
    } else {
        let slug: String = lower
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
            .collect();
        let trimmed_slug = slug.trim_matches('-');
        let id = if trimmed_slug.is_empty() {
            format!("ag-group-{index}")
        } else {
            format!("ag-{trimmed_slug}")
        };
        let title = if raw_name.trim().is_empty() {
            format!("Model Pool {}", index + 1)
        } else {
            raw_name.trim().to_string()
        };
        (id, title)
    }
}

fn is_weekly_bucket(bucket: &AgyUsageBucket) -> bool {
    let win = bucket.window.as_deref().unwrap_or("").to_ascii_lowercase();
    let id = bucket.id.as_deref().unwrap_or("").to_ascii_lowercase();
    let name = bucket.name.as_deref().unwrap_or("").to_ascii_lowercase();
    win.contains("week") || win.contains("7d") || id.contains("week") || name.contains("week")
}

fn is_five_hour_bucket(bucket: &AgyUsageBucket) -> bool {
    let win = bucket.window.as_deref().unwrap_or("").to_ascii_lowercase();
    let id = bucket.id.as_deref().unwrap_or("").to_ascii_lowercase();
    let name = bucket.name.as_deref().unwrap_or("").to_ascii_lowercase();
    win.contains("5h")
        || win.contains("five")
        || win.contains("5_hour")
        || id.contains("5h")
        || name.contains("five hour")
        || name.contains("5-hour")
}

fn classify_agy_error(raw: &str) -> ProviderError {
    let lower = raw.to_ascii_lowercase();
    if lower.contains("unauth")
        || lower.contains("not logged in")
        || lower.contains("not signed in")
        || lower.contains("sign in")
        || lower.contains("login")
        || lower.contains("401")
        || lower.contains("403")
        || lower.contains("expired")
        || lower.contains("credential")
    {
        return ProviderError::AuthExpired(
            "Antigravity CLI not authenticated — run `agy` to sign in".to_string(),
        );
    }
    if lower.contains("429") || lower.contains("rate limit") {
        return ProviderError::RateLimited {
            retry_after_secs: None,
            message: "Antigravity CLI quota query rate limited".to_string(),
        };
    }
    let summary = raw.lines().last().unwrap_or(raw).trim();
    ProviderError::Network(format!("Antigravity CLI (`agy usage`) failed: {summary}"))
}

/// Parses the JSON emitted by `agy usage --json` into Google AI Pro quota groups:
/// - "Gemini Models" (Weekly + 5-Hour)
/// - "Claude & GPT Models" (Weekly + 5-Hour)
pub fn parse_agy_usage_json(
    raw_output: &str,
    source: &DiscoveredSource,
    all_sources: Vec<DiscoveredSource>,
) -> Result<ProviderQuotaSnapshot, ProviderError> {
    let json_slice = extract_json_payload(raw_output);
    let envelope: AgyUsageEnvelope =
        serde_json::from_str(json_slice).map_err(|e| ProviderError::Parse(e.to_string()))?;

    if let Some(status) = envelope.status.as_deref() {
        if !status.eq_ignore_ascii_case("success") {
            let detail = envelope
                .error
                .or(envelope.response)
                .unwrap_or_else(|| format!("agy usage returned status {status}"));
            return Err(classify_agy_error(&detail));
        }
    }

    let raw_groups = envelope
        .command
        .and_then(|c| c.data)
        .map(|d| d.groups)
        .or(envelope.groups)
        .unwrap_or_default();

    let now = Utc::now();
    let mut groups = Vec::new();

    for (idx, grp) in raw_groups.iter().enumerate() {
        let (group_id, group_title) = classify_group(grp.name.as_deref().unwrap_or(""), idx);
        let mut weekly_window: Option<QuotaWindow> = None;
        let mut five_hour_window: Option<QuotaWindow> = None;

        for bucket in &grp.buckets {
            let Some(frac) = bucket.remaining_fraction else {
                continue;
            };
            let remaining_percent = (frac.clamp(0.0, 1.0)) * 100.0;
            let resets_at = normalize_reset_time(bucket.reset_time.as_deref());
            let reset_in_seconds = resets_at
                .as_deref()
                .and_then(|iso| seconds_until_iso(iso, now));

            if is_weekly_bucket(bucket) {
                let win = QuotaWindow {
                    id: bucket
                        .id
                        .clone()
                        .unwrap_or_else(|| format!("{group_id}-weekly")),
                    label: "Weekly Limit Remaining".to_string(),
                    remaining_percent,
                    window_seconds: SEVEN_DAYS_SECS,
                    resets_at,
                    reset_in_seconds,
                };
                match &weekly_window {
                    Some(prev) if prev.remaining_percent <= win.remaining_percent => {}
                    _ => weekly_window = Some(win),
                }
            } else if is_five_hour_bucket(bucket) {
                let win = QuotaWindow {
                    id: bucket
                        .id
                        .clone()
                        .unwrap_or_else(|| format!("{group_id}-5h")),
                    label: "5-Hour Limit Remaining".to_string(),
                    remaining_percent,
                    window_seconds: FIVE_HOURS_SECS,
                    resets_at,
                    reset_in_seconds,
                };
                match &five_hour_window {
                    Some(prev) if prev.remaining_percent <= win.remaining_percent => {}
                    _ => five_hour_window = Some(win),
                }
            }
        }

        if weekly_window.is_some() || five_hour_window.is_some() {
            groups.push(QuotaGroup {
                id: group_id,
                title: group_title,
                weekly_window,
                five_hour_window,
            });
        }
    }

    if groups.is_empty() {
        return Err(ProviderError::Parse(
            "Antigravity CLI returned no quota groups".to_string(),
        ));
    }

    Ok(ProviderQuotaSnapshot {
        provider_id: ProviderId::Antigravity,
        display_name: "Google AI Pro".to_string(),
        plan_badge: "Antigravity".to_string(),
        status: ProviderStatus::Connected,
        source_env: source.environment.clone(),
        source_label: source.label.clone(),
        account_label: source.account_hint.clone(),
        groups,
        last_synced_at: Some(now.to_rfc3339()),
        stale: false,
        last_error: None,
        http_status: Some(200),
        discovered_sources: all_sources,
    })
}

async fn find_native_agy_binary(ctx: &DiscoveryContext) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();

    #[cfg(target_os = "windows")]
    {
        if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
            let base = PathBuf::from(local_app_data);
            candidates.push(base.join("agy").join("bin").join("agy.exe"));
            candidates.push(base.join("agy").join("bin").join("agy.cmd"));
            candidates.push(base.join("Programs").join("antigravity").join("bin").join("agy.exe"));
            candidates.push(base.join("Programs").join("antigravity").join("bin").join("agy.cmd"));
        }
        if let Some(home) = &ctx.native_home {
            candidates.push(home.join(".local").join("bin").join("agy.exe"));
            candidates.push(home.join(".local").join("bin").join("agy.cmd"));
            candidates.push(home.join(".antigravity").join("bin").join("agy.exe"));
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        if let Some(home) = &ctx.native_home {
            candidates.push(home.join(".local").join("bin").join("agy"));
        }
        candidates.push(PathBuf::from("/usr/local/bin/agy"));
        candidates.push(PathBuf::from("/usr/bin/agy"));
    }

    for cand in candidates {
        if cand.is_file() {
            return Some(cand);
        }
    }

    // Fallback: locate `agy` on system PATH silently
    #[cfg(target_os = "windows")]
    let lookup = run_local_silent("where.exe", &["agy"], None, 3).await;
    #[cfg(not(target_os = "windows"))]
    let lookup = run_local_silent("which", &["agy"], None, 3).await;

    if let Ok(out) = lookup {
        for line in out.lines() {
            let trimmed = line.trim();
            if !trimmed.is_empty() && Path::new(trimmed).is_file() {
                return Some(PathBuf::from(trimmed));
            }
        }
    }

    None
}

async fn run_native_agy_usage(bin_path: &str) -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        let lower = bin_path.to_ascii_lowercase();
        if lower.ends_with(".cmd") || lower.ends_with(".bat") {
            return run_local_silent(
                "cmd.exe",
                &["/C", bin_path, "usage", "--json"],
                None,
                AGY_TIMEOUT_SECS,
            )
            .await;
        }
    }
    run_local_silent(bin_path, &["usage", "--json"], None, AGY_TIMEOUT_SECS).await
}

#[async_trait]
impl ProviderAdapter for GoogleGeminiAdapter {
    fn id(&self) -> ProviderId {
        ProviderId::Antigravity
    }

    async fn discover_sources(&self, ctx: &DiscoveryContext) -> Vec<DiscoveredSource> {
        let mut sources = Vec::new();
        let mut seen_native = HashSet::new();

        // 1. Optional custom binary override (`TOKENPULSE_AGY_BIN`)
        if let Ok(custom_bin) = std::env::var("TOKENPULSE_AGY_BIN") {
            let trimmed = custom_bin.trim();
            if !trimmed.is_empty() && Path::new(trimmed).is_file() {
                seen_native.insert(trimmed.to_ascii_lowercase());
                sources.push(DiscoveredSource {
                    id: "antigravity:agy:custom".to_string(),
                    provider_id: ProviderId::Antigravity,
                    environment: ctx.native_env(),
                    distro: None,
                    label: "Custom · Antigravity CLI (agy)".to_string(),
                    path_or_endpoint: trimmed.to_string(),
                    account_hint: None,
                    active: false,
                });
            }
        }

        // 2. Native host Antigravity CLI (`agy`)
        if let Some(native_bin) = find_native_agy_binary(ctx).await {
            let bin_str = native_bin.to_string_lossy().to_string();
            if seen_native.insert(bin_str.to_ascii_lowercase()) {
                sources.push(DiscoveredSource {
                    id: "antigravity:agy:native".to_string(),
                    provider_id: ProviderId::Antigravity,
                    environment: ctx.native_env(),
                    distro: None,
                    label: if cfg!(target_os = "windows") {
                        "Win11 · Antigravity CLI (agy)".to_string()
                    } else {
                        "Local · Antigravity CLI (agy)".to_string()
                    },
                    path_or_endpoint: bin_str,
                    account_hint: None,
                    active: false,
                });
            }
        }

        // 3. Antigravity CLI (`agy`) inside currently running WSL2 distros
        for wsl in &ctx.wsl_homes {
            let user_local_unc = wsl.path.join(".local").join("bin").join("agy");
            let usr_local_unc =
                PathBuf::from(format!(r"\\wsl.localhost\{}\usr\local\bin\agy", wsl.distro));
            let usr_bin_unc =
                PathBuf::from(format!(r"\\wsl.localhost\{}\usr\bin\agy", wsl.distro));

            let linux_bin = if user_local_unc.is_file() {
                Some(format!("/home/{}/.local/bin/agy", wsl.username))
            } else if usr_local_unc.is_file() {
                Some("/usr/local/bin/agy".to_string())
            } else if usr_bin_unc.is_file() {
                Some("/usr/bin/agy".to_string())
            } else if wsl.path.join(".gemini").join("antigravity-cli").exists() {
                run_wsl_exec_as_user(
                    &wsl.distro,
                    Some(&wsl.username),
                    &["sh", "-lc", "command -v agy"],
                    4,
                )
                .await
                .ok()
                .and_then(|out| {
                    out.lines()
                        .map(str::trim)
                        .find(|l| l.starts_with('/'))
                        .map(ToString::to_string)
                })
            } else {
                None
            };

            if let Some(bin_path) = linux_bin {
                sources.push(DiscoveredSource {
                    id: format!("antigravity:agy:wsl:{}:{}", wsl.distro, wsl.username),
                    provider_id: ProviderId::Antigravity,
                    environment: SourceEnvironment::Wsl2,
                    distro: Some(wsl.distro.clone()),
                    label: format!("WSL2 ({}) · Antigravity CLI (agy)", wsl.distro),
                    path_or_endpoint: bin_path,
                    account_hint: None,
                    active: false,
                });
            }
        }

        sources
    }

    async fn fetch_quota(
        &self,
        _ctx: &DiscoveryContext,
        source: &DiscoveredSource,
        all_sources: Vec<DiscoveredSource>,
    ) -> Result<ProviderQuotaSnapshot, ProviderError> {
        let raw_output = if source.environment == SourceEnvironment::Wsl2 {
            let distro = source.distro.as_deref().ok_or_else(|| {
                ProviderError::NotConfigured("Missing WSL2 distro for Antigravity CLI".to_string())
            })?;
            let prefix = format!("antigravity:agy:wsl:{distro}:");
            let username = source
                .id
                .strip_prefix(&prefix)
                .filter(|u| !u.is_empty());

            run_wsl_exec_as_user(
                distro,
                username,
                &[&source.path_or_endpoint, "usage", "--json"],
                AGY_TIMEOUT_SECS,
            )
            .await
            .map_err(|e| classify_agy_error(&e))?
        } else {
            run_native_agy_usage(&source.path_or_endpoint)
                .await
                .map_err(|e| classify_agy_error(&e))?
        };

        parse_agy_usage_json(&raw_output, source, all_sources)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_source() -> DiscoveredSource {
        DiscoveredSource {
            id: "antigravity:agy:wsl:Ubuntu:dev".into(),
            provider_id: ProviderId::Antigravity,
            environment: SourceEnvironment::Wsl2,
            distro: Some("Ubuntu".into()),
            label: "WSL2 (Ubuntu) · Antigravity CLI (agy)".into(),
            path_or_endpoint: "/home/dev/.local/bin/agy".into(),
            account_hint: None,
            active: true,
        }
    }

    #[test]
    fn parses_agy_usage_json_dual_pools_and_ignores_epoch_reset() {
        let json = r#"{
            "conversation_id": "",
            "status": "SUCCESS",
            "response": "Gemini Models\tWeekly Limit Remaining\t67%\t2026-12-13T07:50:03Z\n",
            "command": {
                "name": "usage",
                "data": {
                    "groups": [
                        {
                            "name": "Gemini Models",
                            "buckets": [
                                {
                                    "id": "gemini-weekly",
                                    "name": "Weekly Limit Remaining",
                                    "window": "weekly",
                                    "remaining_fraction": 0.66895,
                                    "reset_time": "2026-12-13T07:50:03Z"
                                },
                                {
                                    "id": "gemini-5h",
                                    "name": "Five Hour Limit Remaining",
                                    "window": "5h",
                                    "remaining_fraction": 0.6837,
                                    "reset_time": "2026-12-06T17:50:03Z"
                                }
                            ]
                        },
                        {
                            "name": "Claude and GPT models",
                            "buckets": [
                                {
                                    "id": "3p-weekly",
                                    "name": "Weekly Limit Remaining",
                                    "window": "weekly",
                                    "remaining_fraction": 0.5,
                                    "reset_time": "2026-12-13T10:07:00Z"
                                },
                                {
                                    "id": "3p-5h",
                                    "name": "Five Hour Limit Remaining",
                                    "window": "5h",
                                    "remaining_fraction": 1,
                                    "reset_time": "1970-01-01T00:00:00Z"
                                }
                            ]
                        }
                    ]
                }
            }
        }"#;

        let src = sample_source();
        let snap = parse_agy_usage_json(json, &src, vec![src.clone()])
            .expect("should parse agy usage JSON");
        assert_eq!(snap.groups.len(), 2);
        assert_eq!(snap.groups[0].title, "Gemini Models");
        assert!((snap.groups[0].weekly_window.as_ref().unwrap().remaining_percent - 66.895).abs() < 0.01);
        assert!((snap.groups[0].five_hour_window.as_ref().unwrap().remaining_percent - 68.37).abs() < 0.01);
        assert!(snap.groups[0].weekly_window.as_ref().unwrap().resets_at.is_some());

        assert_eq!(snap.groups[1].title, "Claude & GPT Models");
        assert!((snap.groups[1].weekly_window.as_ref().unwrap().remaining_percent - 50.0).abs() < 0.01);
        let other_5h = snap.groups[1].five_hour_window.as_ref().unwrap();
        assert!((other_5h.remaining_percent - 100.0).abs() < 0.01);
        assert!(other_5h.resets_at.is_none());
        assert!(other_5h.reset_in_seconds.is_none());
    }

    #[test]
    fn extracts_json_from_log_prefixed_stdout() {
        let noisy = "I1206 Starting cli...\n{\"status\":\"SUCCESS\",\"command\":{\"data\":{\"groups\":[{\"name\":\"Gemini Models\",\"buckets\":[{\"id\":\"gemini-5h\",\"window\":\"5h\",\"remaining_fraction\":0.82,\"reset_time\":\"2026-12-06T18:00:00Z\"}]}]}}}\n";
        let src = sample_source();
        let snap = parse_agy_usage_json(noisy, &src, vec![src.clone()])
            .expect("should parse log-prefixed JSON");
        assert_eq!(snap.groups.len(), 1);
        assert!((snap.groups[0].five_hour_window.as_ref().unwrap().remaining_percent - 82.0).abs() < 0.01);
    }

    #[test]
    fn maps_auth_error_status_to_auth_expired() {
        let err_json = r#"{"status":"ERROR","error":"User is not signed in. Please login first."}"#;
        let src = sample_source();
        let err = parse_agy_usage_json(err_json, &src, vec![src.clone()]).unwrap_err();
        assert!(matches!(err, ProviderError::AuthExpired(_)));
    }
}
