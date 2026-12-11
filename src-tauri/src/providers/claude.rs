use crate::models::{
    seconds_until_iso, DiscoveredSource, ProviderId, ProviderQuotaSnapshot, ProviderStatus,
    QuotaGroup, QuotaWindow, SourceEnvironment,
};
use crate::providers::{parse_retry_after, DiscoveryContext, ProviderAdapter, ProviderError};
use async_trait::async_trait;
use chrono::Utc;
use serde::Deserialize;
use std::path::Path;

const CLAUDE_USAGE_URL: &str = "https://api.anthropic.com/api/oauth/usage";
const FIVE_HOURS_SECS: u64 = 5 * 3600;
const SEVEN_DAYS_SECS: u64 = 7 * 24 * 3600;

pub struct ClaudeAdapter;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClaudeCredentialsFile {
    claude_ai_oauth: Option<ClaudeOAuthBlock>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClaudeOAuthBlock {
    access_token: String,
    expires_at: Option<i64>,
    subscription_type: Option<String>,
}

/// The parts of Claude Code's `~/.claude.json` we read (read-only): the signed-in account email.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClaudeConfigFile {
    oauth_account: Option<ClaudeOauthAccount>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClaudeOauthAccount {
    email_address: Option<String>,
}

/// Email of the account Claude Code is signed in with, from `<home>/.claude.json`.
fn read_claude_account_email(home: &Path) -> Option<String> {
    let raw = std::fs::read_to_string(home.join(".claude.json")).ok()?;
    let parsed: ClaudeConfigFile = serde_json::from_str(&raw).ok()?;
    parsed
        .oauth_account?
        .email_address
        .filter(|e| !e.trim().is_empty())
}

#[derive(Debug, Deserialize)]
struct ClaudeUsageResponse {
    five_hour: Option<ClaudeWindowPayload>,
    seven_day: Option<ClaudeWindowPayload>,
}

#[derive(Debug, Deserialize)]
struct ClaudeWindowPayload {
    utilization: f64,
    resets_at: Option<String>,
}

fn read_claude_creds(path: &Path) -> Option<ClaudeOAuthBlock> {
    let raw = std::fs::read_to_string(path).ok()?;
    let parsed: ClaudeCredentialsFile = serde_json::from_str(&raw).ok()?;
    parsed.claude_ai_oauth
}

fn format_plan_badge(sub_type: Option<&str>) -> String {
    match sub_type.map(|s| s.to_ascii_lowercase()).as_deref() {
        Some("max") => "Max".to_string(),
        Some("team") => "Team".to_string(),
        Some("enterprise") => "Enterprise".to_string(),
        Some("pro") => "Pro".to_string(),
        _ => "Subscription".to_string(),
    }
}

pub fn parse_claude_usage_json(
    body: &str,
    plan_badge: String,
    source: &DiscoveredSource,
    all_sources: Vec<DiscoveredSource>,
    http_status: u16,
) -> Result<ProviderQuotaSnapshot, ProviderError> {
    let payload: ClaudeUsageResponse =
        serde_json::from_str(body).map_err(|e| ProviderError::Parse(e.to_string()))?;
    let now = Utc::now();

    let five_hour_window = payload.five_hour.map(|w| QuotaWindow {
        id: "claude_5h".to_string(),
        label: "5-Hour Limit Remaining".to_string(),
        remaining_percent: (100.0 - w.utilization).clamp(0.0, 100.0),
        window_seconds: FIVE_HOURS_SECS,
        reset_in_seconds: w.resets_at.as_deref().and_then(|r| seconds_until_iso(r, now)),
        resets_at: w.resets_at,
    });

    let weekly_window = payload.seven_day.map(|w| QuotaWindow {
        id: "claude_weekly".to_string(),
        label: "Weekly Limit Remaining".to_string(),
        remaining_percent: (100.0 - w.utilization).clamp(0.0, 100.0),
        window_seconds: SEVEN_DAYS_SECS,
        reset_in_seconds: w.resets_at.as_deref().and_then(|r| seconds_until_iso(r, now)),
        resets_at: w.resets_at,
    });

    let groups = if weekly_window.is_some() || five_hour_window.is_some() {
        vec![QuotaGroup {
            id: "claude-pro".to_string(),
            title: "Claude Subscription".to_string(),
            weekly_window,
            five_hour_window,
        }]
    } else {
        Vec::new()
    };

    Ok(ProviderQuotaSnapshot {
        provider_id: ProviderId::Claude,
        display_name: "Claude".to_string(),
        plan_badge,
        status: ProviderStatus::Connected,
        source_env: source.environment.clone(),
        source_label: source.label.clone(),
        account_label: source.account_hint.clone(),
        groups,
        last_synced_at: Some(now.to_rfc3339()),
        stale: false,
        last_error: None,
        http_status: Some(http_status),
        discovered_sources: all_sources,
    })
}

#[async_trait]
impl ProviderAdapter for ClaudeAdapter {
    fn id(&self) -> ProviderId {
        ProviderId::Claude
    }

    async fn discover_sources(&self, ctx: &DiscoveryContext) -> Vec<DiscoveredSource> {
        let mut sources = Vec::new();

        if let Ok(custom_path) = std::env::var("TOKENPULSE_CLAUDE_CREDENTIALS") {
            let path = Path::new(&custom_path);
            if path.exists() {
                sources.push(DiscoveredSource {
                    id: "claude:custom_env".to_string(),
                    provider_id: ProviderId::Claude,
                    environment: ctx.native_env(),
                    distro: None,
                    label: "Custom · Claude Credentials".to_string(),
                    path_or_endpoint: custom_path,
                    account_hint: None,
                    active: false,
                });
            }
        }

        if std::env::var("TOKENPULSE_CLAUDE_SESSION_KEY")
            .ok()
            .filter(|v| !v.trim().is_empty())
            .is_some()
            && std::env::var("TOKENPULSE_CLAUDE_ORG_ID")
                .ok()
                .filter(|v| !v.trim().is_empty())
                .is_some()
        {
            sources.push(DiscoveredSource {
                id: "claude:web_session".to_string(),
                provider_id: ProviderId::Claude,
                environment: SourceEnvironment::BrowserBridge,
                distro: None,
                label: "Claude.ai Session Key".to_string(),
                path_or_endpoint: "env:TOKENPULSE_CLAUDE_SESSION_KEY".to_string(),
                account_hint: None,
                active: false,
            });
        }

        if std::env::var("CLAUDE_CODE_OAUTH_TOKEN")
            .ok()
            .filter(|t| !t.trim().is_empty())
            .is_some()
        {
            sources.push(DiscoveredSource {
                id: "claude:env".to_string(),
                provider_id: ProviderId::Claude,
                environment: ctx.native_env(),
                distro: None,
                label: "Environment OAuth Token".to_string(),
                path_or_endpoint: "env:CLAUDE_CODE_OAUTH_TOKEN".to_string(),
                account_hint: None,
                active: false,
            });
        }

        if let Some(home) = &ctx.native_home {
            let cred_path = home.join(".claude").join(".credentials.json");
            if cred_path.exists() {
                sources.push(DiscoveredSource {
                    id: "claude:native".to_string(),
                    provider_id: ProviderId::Claude,
                    environment: ctx.native_env(),
                    distro: None,
                    label: if cfg!(target_os = "windows") {
                        "Win11 · Claude Code CLI".to_string()
                    } else {
                        "Local · Claude Code CLI".to_string()
                    },
                    path_or_endpoint: cred_path.to_string_lossy().to_string(),
                    account_hint: read_claude_account_email(home),
                    active: false,
                });
            }
        }

        for wsl in &ctx.wsl_homes {
            let cred_path = wsl.path.join(".claude").join(".credentials.json");
            if cred_path.exists() {
                sources.push(DiscoveredSource {
                    id: format!("claude:wsl:{}:{}", wsl.distro, wsl.username),
                    provider_id: ProviderId::Claude,
                    environment: SourceEnvironment::Wsl2,
                    distro: Some(wsl.distro.clone()),
                    label: format!("WSL2 ({}) · Claude CLI", wsl.distro),
                    path_or_endpoint: cred_path.to_string_lossy().to_string(),
                    account_hint: read_claude_account_email(&wsl.path),
                    active: false,
                });
            }
        }

        // Sort so the freshest (highest expiresAt) Claude credentials across Win11 & WSL2 are tried first
        sources.sort_by(|a, b| {
            let exp_a = read_claude_creds(Path::new(&a.path_or_endpoint))
                .and_then(|c| c.expires_at)
                .unwrap_or(0);
            let exp_b = read_claude_creds(Path::new(&b.path_or_endpoint))
                .and_then(|c| c.expires_at)
                .unwrap_or(0);
            exp_b.cmp(&exp_a)
        });

        sources
    }

    async fn fetch_quota(
        &self,
        ctx: &DiscoveryContext,
        source: &DiscoveredSource,
        all_sources: Vec<DiscoveredSource>,
    ) -> Result<ProviderQuotaSnapshot, ProviderError> {
        if source.path_or_endpoint == "env:TOKENPULSE_CLAUDE_SESSION_KEY" {
            let session_key = std::env::var("TOKENPULSE_CLAUDE_SESSION_KEY")
                .map_err(|_| ProviderError::NotConfigured("TOKENPULSE_CLAUDE_SESSION_KEY missing".into()))?;
            let org_id = std::env::var("TOKENPULSE_CLAUDE_ORG_ID")
                .map_err(|_| ProviderError::NotConfigured("TOKENPULSE_CLAUDE_ORG_ID missing".into()))?;
            let url = format!("https://claude.ai/api/organizations/{org_id}/usage");
            let resp = ctx
                .http_client
                .get(&url)
                .header("Cookie", format!("sessionKey={session_key}"))
                .header("Accept", "application/json")
                .send()
                .await
                .map_err(|e| ProviderError::Network(e.to_string()))?;
            let status = resp.status();
            if status.as_u16() == 401 || status.as_u16() == 403 {
                return Err(ProviderError::AuthExpired(
                    "Claude web sessionKey expired — update TOKENPULSE_CLAUDE_SESSION_KEY".into(),
                ));
            }
            if !status.is_success() {
                return Err(ProviderError::Network(format!(
                    "claude.ai usage endpoint returned HTTP {}",
                    status.as_u16()
                )));
            }
            let body = resp
                .text()
                .await
                .map_err(|e| ProviderError::Network(e.to_string()))?;
            // The web usage endpoint does not report the plan, so use the neutral default badge.
            let badge = ProviderId::Claude.default_plan_badge().to_string();
            return parse_claude_usage_json(&body, badge, source, all_sources, status.as_u16());
        }

        let (access_token, plan_badge) = if source.path_or_endpoint == "env:CLAUDE_CODE_OAUTH_TOKEN"
        {
            let token = std::env::var("CLAUDE_CODE_OAUTH_TOKEN")
                .map_err(|_| ProviderError::NotConfigured("CLAUDE_CODE_OAUTH_TOKEN missing".into()))?;
            // A bare env token carries no plan type.
            (token, ProviderId::Claude.default_plan_badge().to_string())
        } else {
            let creds = read_claude_creds(Path::new(&source.path_or_endpoint)).ok_or_else(|| {
                ProviderError::AuthExpired("Unable to read Claude .credentials.json".to_string())
            })?;
            let badge = format_plan_badge(creds.subscription_type.as_deref());
            (creds.access_token, badge)
        };

        let resp = ctx
            .http_client
            .get(CLAUDE_USAGE_URL)
            .header("Authorization", format!("Bearer {access_token}"))
            .header("anthropic-beta", "oauth-2025-04-20")
            .header("User-Agent", "claude-code/1.0.0")
            .header("Content-Type", "application/json")
            .send()
            .await
            .map_err(|e| ProviderError::Network(e.to_string()))?;

        let status = resp.status();
        let retry_after = parse_retry_after(resp.headers());

        if status.as_u16() == 401 || status.as_u16() == 403 {
            return Err(ProviderError::AuthExpired(format!(
                "Claude token expired ({}) — run `claude` once in that terminal to refresh, then click Test",
                source.label
            )));
        }
        if status.as_u16() == 429 {
            return Err(ProviderError::RateLimited {
                retry_after_secs: retry_after,
                message: "Anthropic usage endpoint rate limited (429)".to_string(),
            });
        }
        if !status.is_success() {
            return Err(ProviderError::Network(format!(
                "Anthropic usage endpoint returned HTTP {}",
                status.as_u16()
            )));
        }

        let body = resp
            .text()
            .await
            .map_err(|e| ProviderError::Network(e.to_string()))?;

        parse_claude_usage_json(&body, plan_badge, source, all_sources, status.as_u16())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_claude_utilization_to_remaining_percent() {
        let json = r#"{
            "five_hour": { "utilization": 76.0, "resets_at": "2026-12-06T20:00:00Z" },
            "seven_day": { "utilization": 38.0, "resets_at": "2026-12-10T09:00:00Z" }
        }"#;
        let src = DiscoveredSource {
            id: "claude:wsl:Ubuntu:dev".into(),
            provider_id: ProviderId::Claude,
            environment: SourceEnvironment::Wsl2,
            distro: Some("Ubuntu".into()),
            label: "WSL2 (Ubuntu) · Claude CLI".into(),
            path_or_endpoint: "/home/dev/.claude/.credentials.json".into(),
            account_hint: None,
            active: true,
        };
        let snap = parse_claude_usage_json(json, "Pro".into(), &src, vec![src.clone()], 200)
            .expect("should parse claude payload");
        let group = &snap.groups[0];
        assert_eq!(group.five_hour_window.as_ref().unwrap().remaining_percent, 24.0);
        assert_eq!(group.weekly_window.as_ref().unwrap().remaining_percent, 62.0);
    }

    #[test]
    fn reads_account_email_from_claude_config() {
        let home = std::env::temp_dir().join(format!("tokenpulse-claude-home-{}", std::process::id()));
        std::fs::create_dir_all(&home).unwrap();
        std::fs::write(
            home.join(".claude.json"),
            r#"{"projects":{},"oauthAccount":{"accountUuid":"x","emailAddress":"dev@example.com"}}"#,
        )
        .unwrap();
        assert_eq!(read_claude_account_email(&home).as_deref(), Some("dev@example.com"));
        std::fs::write(home.join(".claude.json"), r#"{"projects":{}}"#).unwrap();
        assert_eq!(read_claude_account_email(&home), None);
    }
}
