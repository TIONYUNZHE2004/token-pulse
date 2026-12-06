use crate::models::{
    seconds_until_iso, DiscoveredSource, ProviderId, ProviderQuotaSnapshot, ProviderStatus,
    QuotaGroup, QuotaWindow, SourceEnvironment,
};
use crate::providers::{parse_retry_after, DiscoveryContext, ProviderAdapter, ProviderError};
use async_trait::async_trait;
use chrono::Utc;
use serde::Deserialize;
use std::path::Path;

const CLOUDCODE_LOAD_URL: &str = "https://cloudcode-pa.googleapis.com/v1internal:loadCodeAssist";
const CLOUDCODE_QUOTA_URL: &str = "https://cloudcode-pa.googleapis.com/v1internal:retrieveUserQuota";
const FIVE_HOURS_SECS: u64 = 5 * 3600;
const SEVEN_DAYS_SECS: u64 = 7 * 24 * 3600;

pub struct GoogleGeminiAdapter;

#[derive(Debug, Deserialize)]
struct GeminiOAuthCreds {
    access_token: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct LoadCodeAssistResponse {
    cloudaicompanion_project: Option<String>,
    current_tier: Option<GoogleTierInfo>,
}

#[derive(Debug, Deserialize)]
struct GoogleTierInfo {
    name: Option<String>,
    id: Option<String>,
}

#[derive(Debug, Deserialize)]
struct RetrieveUserQuotaResponse {
    buckets: Option<Vec<GoogleQuotaBucket>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GoogleQuotaBucket {
    model_id: Option<String>,
    remaining_fraction: Option<f64>,
    reset_time: Option<String>,
}

// --- Antigravity local Connect-RPC GetUserStatus schema (per CodexBar / AI-Usage-for-Windows) ---

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AntigravityUserStatusResponse {
    user_status: Option<AntigravityUserStatus>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AntigravityUserStatus {
    email: Option<String>,
    cascade_model_config_data: Option<AntigravityModelConfigData>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AntigravityModelConfigData {
    client_model_configs: Option<Vec<AntigravityClientModelConfig>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AntigravityClientModelConfig {
    label: Option<String>,
    model_or_alias: Option<AntigravityModelAlias>,
    quota_info: Option<AntigravityQuotaInfo>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AntigravityModelAlias {
    model: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AntigravityQuotaInfo {
    remaining_fraction: Option<f64>,
    reset_time: Option<String>,
    weekly_remaining_fraction: Option<f64>,
    weekly_reset_time: Option<String>,
}

fn read_gemini_oauth(path: &Path) -> Option<GeminiOAuthCreds> {
    let raw = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

/// Parses Antigravity's `GetUserStatus` Connect-RPC response into two groups:
/// 1) "Gemini Models" (Weekly + 5-Hour)
/// 2) "Claude & GPT Models" (Weekly + 5-Hour)
pub fn parse_antigravity_user_status_json(
    body: &str,
    source: &DiscoveredSource,
    all_sources: Vec<DiscoveredSource>,
    http_status: u16,
) -> Result<ProviderQuotaSnapshot, ProviderError> {
    let payload: AntigravityUserStatusResponse =
        serde_json::from_str(body).map_err(|e| ProviderError::Parse(e.to_string()))?;
    let now = Utc::now();

    let status = payload
        .user_status
        .ok_or_else(|| ProviderError::Parse("Missing userStatus in GetUserStatus response".into()))?;
    let configs = status
        .cascade_model_config_data
        .and_then(|d| d.client_model_configs)
        .unwrap_or_default();

    let mut gemini_5h: Option<(f64, Option<String>)> = None;
    let mut gemini_wk: Option<(f64, Option<String>)> = None;
    let mut other_5h: Option<(f64, Option<String>)> = None;
    let mut other_wk: Option<(f64, Option<String>)> = None;

    for cfg in &configs {
        let Some(qi) = &cfg.quota_info else {
            continue;
        };
        let label = cfg.label.as_deref().unwrap_or("").to_ascii_lowercase();
        let model = cfg
            .model_or_alias
            .as_ref()
            .and_then(|m| m.model.as_deref())
            .unwrap_or("")
            .to_ascii_lowercase();

        let is_claude_or_gpt = label.contains("claude")
            || label.contains("gpt")
            || model.contains("claude")
            || model.contains("gpt")
            || model.contains("openai");

        if let Some(frac) = qi.remaining_fraction {
            let pct = (frac.clamp(0.0, 1.0)) * 100.0;
            let slot = if is_claude_or_gpt {
                &mut other_5h
            } else {
                &mut gemini_5h
            };
            match slot {
                Some((prev, _)) if *prev <= pct => {}
                _ => *slot = Some((pct, qi.reset_time.clone())),
            }
        }

        if let Some(w_frac) = qi.weekly_remaining_fraction {
            let pct = (w_frac.clamp(0.0, 1.0)) * 100.0;
            let slot = if is_claude_or_gpt {
                &mut other_wk
            } else {
                &mut gemini_wk
            };
            match slot {
                Some((prev, _)) if *prev <= pct => {}
                _ => *slot = Some((pct, qi.weekly_reset_time.clone())),
            }
        }
    }

    let make_win = |id: &str, label: &str, secs: u64, slot: Option<(f64, Option<String>)>| {
        slot.map(|(rem, reset)| QuotaWindow {
            id: id.to_string(),
            label: label.to_string(),
            remaining_percent: rem,
            window_seconds: secs,
            reset_in_seconds: reset.as_deref().and_then(|r| seconds_until_iso(r, now)),
            resets_at: reset,
        })
    };

    let mut groups = Vec::new();
    if gemini_wk.is_some() || gemini_5h.is_some() {
        groups.push(QuotaGroup {
            id: "ag-gemini".to_string(),
            title: "Gemini Models".to_string(),
            weekly_window: make_win("ag-gemini-weekly", "Weekly Limit Remaining", SEVEN_DAYS_SECS, gemini_wk),
            five_hour_window: make_win("ag-gemini-5h", "5-Hour Limit Remaining", FIVE_HOURS_SECS, gemini_5h),
        });
    }
    if other_wk.is_some() || other_5h.is_some() {
        groups.push(QuotaGroup {
            id: "ag-claude-gpt".to_string(),
            title: "Claude & GPT Models".to_string(),
            weekly_window: make_win("ag-other-weekly", "Weekly Limit Remaining", SEVEN_DAYS_SECS, other_wk),
            five_hour_window: make_win("ag-other-5h", "5-Hour Limit Remaining", FIVE_HOURS_SECS, other_5h),
        });
    }

    Ok(ProviderQuotaSnapshot {
        provider_id: ProviderId::Antigravity,
        display_name: "Google AI Pro".to_string(),
        plan_badge: "Antigravity".to_string(),
        status: ProviderStatus::Connected,
        source_env: source.environment.clone(),
        source_label: source.label.clone(),
        account_label: status.email.or_else(|| source.account_hint.clone()),
        groups,
        last_synced_at: Some(now.to_rfc3339()),
        stale: false,
        last_error: None,
        http_status: Some(http_status),
        discovered_sources: all_sources,
    })
}

/// Groups Google Cloud Code Assist / Gemini CLI quota buckets into
/// "Gemini Models" and "Claude & GPT Models".
pub fn parse_google_quota_json(
    body: &str,
    plan_badge: String,
    source: &DiscoveredSource,
    all_sources: Vec<DiscoveredSource>,
    http_status: u16,
) -> Result<ProviderQuotaSnapshot, ProviderError> {
    let payload: RetrieveUserQuotaResponse =
        serde_json::from_str(body).map_err(|e| ProviderError::Parse(e.to_string()))?;
    let now = Utc::now();

    let buckets = payload.buckets.unwrap_or_default();
    let mut gemini_min: Option<(f64, Option<String>)> = None;
    let mut other_min: Option<(f64, Option<String>)> = None;

    for b in &buckets {
        let remaining = (b.remaining_fraction.unwrap_or(1.0).clamp(0.0, 1.0)) * 100.0;
        let model = b.model_id.as_deref().unwrap_or("").to_ascii_lowercase();
        let target = if model.contains("claude") || model.contains("gpt") || model.contains("openai")
        {
            &mut other_min
        } else {
            &mut gemini_min
        };
        match target {
            Some((prev, _)) if *prev <= remaining => {}
            _ => *target = Some((remaining, b.reset_time.clone())),
        }
    }

    let mut groups = Vec::new();
    if let Some((rem, reset)) = gemini_min {
        groups.push(QuotaGroup {
            id: "ag-gemini".to_string(),
            title: "Gemini Models".to_string(),
            weekly_window: None,
            five_hour_window: Some(QuotaWindow {
                id: "ag-gemini-5h".to_string(),
                label: "5-Hour Limit Remaining".to_string(),
                remaining_percent: rem,
                window_seconds: FIVE_HOURS_SECS,
                reset_in_seconds: reset.as_deref().and_then(|r| seconds_until_iso(r, now)),
                resets_at: reset,
            }),
        });
    }
    if let Some((rem, reset)) = other_min {
        groups.push(QuotaGroup {
            id: "ag-claude-gpt".to_string(),
            title: "Claude & GPT Models".to_string(),
            weekly_window: Some(QuotaWindow {
                id: "ag-other-weekly".to_string(),
                label: "Weekly Limit Remaining".to_string(),
                remaining_percent: rem,
                window_seconds: SEVEN_DAYS_SECS,
                reset_in_seconds: reset.as_deref().and_then(|r| seconds_until_iso(r, now)),
                resets_at: reset,
            }),
            five_hour_window: None,
        });
    }

    Ok(ProviderQuotaSnapshot {
        provider_id: ProviderId::Antigravity,
        display_name: "Google AI Pro".to_string(),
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

/// Discovers ALL listening loopback/wildcard ports and CSRF tokens for running Antigravity
/// or `agy` language server processes on Windows without flashing a console window.
#[cfg(target_os = "windows")]
async fn discover_antigravity_local_rpcs() -> Vec<(Vec<u16>, String, String)> {
    use crate::wsl::run_local_silent;

    let ps_script = r#"
$procs = Get-CimInstance Win32_Process | Where-Object {
  ($_.Name -like '*language_server*' -or $_.Name -like '*antigravity*' -or $_.Name -like 'agy*') -and
  ($_.CommandLine -match '--csrf_token' -or $_.CommandLine -match '--extension_server_csrf_token')
}
foreach ($proc in $procs) {
  $csrf = $null
  if ($proc.CommandLine -match '--csrf_token[=\s]+([a-zA-Z0-9_-]+)') { $csrf = $Matches[1] }
  elseif ($proc.CommandLine -match '--extension_server_csrf_token[=\s]+([a-zA-Z0-9_-]+)') { $csrf = $Matches[1] }
  if (-not $csrf) { continue }
  $ports = @()
  $conns = Get-NetTCPConnection -OwningProcess $proc.ProcessId -State Listen -ErrorAction SilentlyContinue |
    Where-Object { $_.LocalAddress -in @('127.0.0.1','::1','0.0.0.0','::','::ffff:127.0.0.1') }
  foreach ($c in $conns) { $ports += $c.LocalPort }
  if ($proc.CommandLine -match '--extension_server_port[=\s]+(\d+)') {
    $extPort = [int]$Matches[1]
    if ($ports -notcontains $extPort) { $ports += $extPort }
  }
  $uniquePorts = ($ports | Select-Object -Unique) -join ','
  if ($uniquePorts) {
    Write-Output "$($proc.ProcessId)|$uniquePorts|$csrf"
  }
}
"#;

    let Ok(out) = run_local_silent(
        "powershell.exe",
        &["-NoProfile", "-NonInteractive", "-Command", ps_script],
        None,
        6,
    )
    .await
    else {
        return Vec::new();
    };

    let mut found = Vec::new();
    for line in out.lines() {
        let parts: Vec<&str> = line.trim().split('|').collect();
        if parts.len() == 3 {
            let pid_str = parts[0].to_string();
            let ports: Vec<u16> = parts[1]
                .split(',')
                .filter_map(|p| p.trim().parse::<u16>().ok())
                .collect();
            let csrf = parts[2].to_string();
            if !ports.is_empty() && !csrf.is_empty() {
                found.push((ports, csrf, pid_str));
            }
        }
    }
    found
}

#[cfg(not(target_os = "windows"))]
async fn discover_antigravity_local_rpcs() -> Vec<(Vec<u16>, String, String)> {
    Vec::new()
}

/// Also discovers Antigravity language server running inside active WSL2 distros
/// (when Antigravity IDE is connected to a WSL2 remote workspace!).
#[cfg(target_os = "windows")]
async fn discover_wsl_antigravity_rpcs(wsl_distros: &[String]) -> Vec<(String, Vec<u16>, String)> {
    use crate::wsl::run_wsl_exec;

    let mut results = Vec::new();
    let script = r#"
for p in /proc/[0-9]*/cmdline; do
  pid=$(echo "$p" | cut -d/ -f3)
  cmd=$(tr '\0' ' ' < "$p" 2>/dev/null)
  case "$cmd" in
    *language_server*csrf_token*|*antigravity*csrf_token*|*agy*csrf_token*)
      csrf=$(echo "$cmd" | sed -n 's/.*--\(extension_server_\)\{0,1\}csrf_token[= ]\([a-zA-Z0-9_-]*\).*/\2/p')
      ports=$(ss -tlnp 2>/dev/null | grep "pid=$pid," | awk '{print $4}' | sed 's/.*://' | sort -u | tr '\n' ',' | sed 's/,$//')
      if [ -n "$csrf" ] && [ -n "$ports" ]; then
        echo "$ports|$csrf"
      fi
      ;;
  esac
done
"#;

    for distro in wsl_distros {
        if let Ok(out) = run_wsl_exec(distro, &["sh", "-c", script], 5).await {
            for line in out.lines() {
                if let Some((ports_str, csrf)) = line.trim().split_once('|') {
                    let ports: Vec<u16> = ports_str
                        .split(',')
                        .filter_map(|p| p.trim().parse::<u16>().ok())
                        .collect();
                    if !ports.is_empty() && !csrf.is_empty() {
                        results.push((distro.clone(), ports, csrf.to_string()));
                    }
                }
            }
        }
    }
    results
}

#[cfg(not(target_os = "windows"))]
async fn discover_wsl_antigravity_rpcs(_wsl_distros: &[String]) -> Vec<(String, Vec<u16>, String)> {
    Vec::new()
}

#[async_trait]
impl ProviderAdapter for GoogleGeminiAdapter {
    fn id(&self) -> ProviderId {
        ProviderId::Antigravity
    }

    async fn discover_sources(&self, ctx: &DiscoveryContext) -> Vec<DiscoveredSource> {
        let mut sources = Vec::new();

        // 1. Live running Antigravity Language Server RPC on Windows (multi-port probe)
        for (ports, csrf, pid_str) in discover_antigravity_local_rpcs().await {
            let ports_csv = ports
                .iter()
                .map(|p| p.to_string())
                .collect::<Vec<_>>()
                .join(",");
            sources.push(DiscoveredSource {
                id: format!("antigravity:local_rpc:{pid_str}"),
                provider_id: ProviderId::Antigravity,
                environment: SourceEnvironment::AntigravityRpc,
                distro: None,
                label: format!("Win11 · Antigravity RPC (PID {pid_str})"),
                path_or_endpoint: format!("ports:{ports_csv}|{csrf}"),
                account_hint: None,
                active: false,
            });
        }

        // 1b. Live running Antigravity Language Server inside active WSL2 distros (remote WSL workspaces!)
        let mut unique_distros: Vec<String> = ctx
            .wsl_homes
            .iter()
            .map(|h| h.distro.clone())
            .collect();
        unique_distros.sort();
        unique_distros.dedup();
        for (distro, ports, csrf) in discover_wsl_antigravity_rpcs(&unique_distros).await {
            let ports_csv = ports
                .iter()
                .map(|p| p.to_string())
                .collect::<Vec<_>>()
                .join(",");
            sources.push(DiscoveredSource {
                id: format!("antigravity:wsl_rpc:{distro}"),
                provider_id: ProviderId::Antigravity,
                environment: SourceEnvironment::AntigravityRpc,
                distro: Some(distro.clone()),
                label: format!("WSL2 ({distro}) · Antigravity RPC"),
                path_or_endpoint: format!("ports:{ports_csv}|{csrf}"),
                account_hint: None,
                active: false,
            });
        }

        // 2. Explicit custom env override
        if let Ok(custom_path) = std::env::var("TOKENPULSE_GEMINI_CREDENTIALS") {
            let path = Path::new(&custom_path);
            if path.exists() {
                sources.push(DiscoveredSource {
                    id: "antigravity:custom_env".to_string(),
                    provider_id: ProviderId::Antigravity,
                    environment: ctx.native_env(),
                    distro: None,
                    label: "Custom · Gemini Credentials".to_string(),
                    path_or_endpoint: custom_path,
                    account_hint: None,
                    active: false,
                });
            }
        }

        // 3. Gemini CLI OAuth on native host
        if let Some(home) = &ctx.native_home {
            let oauth_path = home.join(".gemini").join("oauth_creds.json");
            if oauth_path.exists() {
                sources.push(DiscoveredSource {
                    id: "antigravity:gemini-cli:native".to_string(),
                    provider_id: ProviderId::Antigravity,
                    environment: ctx.native_env(),
                    distro: None,
                    label: if cfg!(target_os = "windows") {
                        "Win11 · Gemini CLI".to_string()
                    } else {
                        "Local · Gemini CLI".to_string()
                    },
                    path_or_endpoint: oauth_path.to_string_lossy().to_string(),
                    account_hint: None,
                    active: false,
                });
            }
        }

        // 4. Gemini CLI OAuth inside running WSL2 distros
        for wsl in &ctx.wsl_homes {
            let oauth_path = wsl.path.join(".gemini").join("oauth_creds.json");
            if oauth_path.exists() {
                sources.push(DiscoveredSource {
                    id: format!("antigravity:wsl:{}:{}", wsl.distro, wsl.username),
                    provider_id: ProviderId::Antigravity,
                    environment: SourceEnvironment::Wsl2,
                    distro: Some(wsl.distro.clone()),
                    label: format!("WSL2 ({}) · Gemini CLI", wsl.distro),
                    path_or_endpoint: oauth_path.to_string_lossy().to_string(),
                    account_hint: None,
                    active: false,
                });
            }
        }

        sources
    }

    async fn fetch_quota(
        &self,
        ctx: &DiscoveryContext,
        source: &DiscoveredSource,
        all_sources: Vec<DiscoveredSource>,
    ) -> Result<ProviderQuotaSnapshot, ProviderError> {
        if source.environment == SourceEnvironment::AntigravityRpc {
            let (ports_part, csrf) = source
                .path_or_endpoint
                .split_once('|')
                .ok_or_else(|| ProviderError::NotConfigured("Antigravity RPC endpoint unavailable".into()))?;
            let ports_csv = ports_part.strip_prefix("ports:").unwrap_or(ports_part);
            let ports: Vec<u16> = ports_csv
                .split(',')
                .filter_map(|p| p.trim().parse::<u16>().ok())
                .collect();

            let local_client = reqwest::Client::builder()
                .danger_accept_invalid_certs(true)
                .timeout(std::time::Duration::from_secs(4))
                .build()
                .map_err(|e| ProviderError::Network(e.to_string()))?;

            let req_body = serde_json::json!({
                "metadata": {
                    "ideName": "antigravity",
                    "extensionName": "antigravity",
                    "locale": "en"
                }
            });

            let mut last_err = "Antigravity GetUserStatus did not respond on any listening port".to_string();
            for port in ports {
                for scheme in ["https", "http"] {
                    let url = format!(
                        "{scheme}://127.0.0.1:{port}/exa.language_server_pb.LanguageServerService/GetUserStatus"
                    );
                    let Ok(resp) = local_client
                        .post(&url)
                        .header("Content-Type", "application/json")
                        .header("Connect-Protocol-Version", "1")
                        .header("X-Codeium-Csrf-Token", csrf)
                        .json(&req_body)
                        .send()
                        .await
                    else {
                        continue;
                    };

                    let status = resp.status();
                    if !status.is_success() {
                        last_err = format!("Antigravity port {port} returned HTTP {}", status.as_u16());
                        continue;
                    }
                    if let Ok(body) = resp.text().await {
                        if let Ok(snap) = parse_antigravity_user_status_json(
                            &body,
                            source,
                            all_sources.clone(),
                            status.as_u16(),
                        ) {
                            if !snap.groups.is_empty() {
                                return Ok(snap);
                            }
                        }
                    }
                }
            }

            return Err(ProviderError::Network(last_err));
        }

        let creds = read_gemini_oauth(Path::new(&source.path_or_endpoint)).ok_or_else(|| {
            ProviderError::AuthExpired("Unable to read Gemini oauth_creds.json".to_string())
        })?;

        let load_resp = ctx
            .http_client
            .post(CLOUDCODE_LOAD_URL)
            .bearer_auth(&creds.access_token)
            .json(&serde_json::json!({
                "metadata": { "ideType": "GEMINI_CLI" }
            }))
            .send()
            .await
            .map_err(|e| ProviderError::Network(e.to_string()))?;

        let load_status = load_resp.status();
        if load_status.as_u16() == 401 || load_status.as_u16() == 403 {
            return Err(ProviderError::AuthExpired(
                "Gemini CLI OAuth token expired — run `gemini` to re-authenticate".to_string(),
            ));
        }

        let load_info: LoadCodeAssistResponse = load_resp.json().await.unwrap_or(LoadCodeAssistResponse {
            cloudaicompanion_project: None,
            current_tier: None,
        });

        let plan_badge = load_info
            .current_tier
            .and_then(|t| t.name.or(t.id))
            .unwrap_or_else(|| "Antigravity".to_string());

        let quota_body = match load_info.cloudaicompanion_project {
            Some(project) => serde_json::json!({ "project": project }),
            None => serde_json::json!({}),
        };

        let resp = ctx
            .http_client
            .post(CLOUDCODE_QUOTA_URL)
            .bearer_auth(&creds.access_token)
            .json(&quota_body)
            .send()
            .await
            .map_err(|e| ProviderError::Network(e.to_string()))?;

        let status = resp.status();
        let retry_after = parse_retry_after(resp.headers());

        if status.as_u16() == 401 || status.as_u16() == 403 {
            return Err(ProviderError::AuthExpired(
                "Gemini CLI OAuth token expired — run `gemini` to re-authenticate".to_string(),
            ));
        }
        if status.as_u16() == 429 {
            return Err(ProviderError::RateLimited {
                retry_after_secs: retry_after,
                message: "Google quota endpoint rate limited (429)".to_string(),
            });
        }
        if !status.is_success() {
            return Err(ProviderError::Network(format!(
                "Google retrieveUserQuota returned HTTP {}",
                status.as_u16()
            )));
        }

        let body = resp
            .text()
            .await
            .map_err(|e| ProviderError::Network(e.to_string()))?;

        parse_google_quota_json(&body, plan_badge, source, all_sources, status.as_u16())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_antigravity_get_user_status_dual_pools() {
        let json = r#"{
            "userStatus": {
                "email": "user@example.com",
                "cascadeModelConfigData": {
                    "clientModelConfigs": [
                        {
                            "label": "Gemini 3 Pro",
                            "modelOrAlias": { "model": "gemini-3-pro" },
                            "quotaInfo": {
                                "remainingFraction": 0.89,
                                "resetTime": "2026-12-06T18:00:00Z",
                                "weeklyRemainingFraction": 0.72,
                                "weeklyResetTime": "2026-12-13T08:00:00Z"
                            }
                        },
                        {
                            "label": "Claude Sonnet",
                            "modelOrAlias": { "model": "claude-sonnet" },
                            "quotaInfo": {
                                "remainingFraction": 0.0,
                                "resetTime": "2026-12-06T15:20:00Z",
                                "weeklyRemainingFraction": 0.50,
                                "weeklyResetTime": "2026-12-13T08:00:00Z"
                            }
                        }
                    ]
                }
            }
        }"#;
        let src = DiscoveredSource {
            id: "antigravity:local_rpc".into(),
            provider_id: ProviderId::Antigravity,
            environment: SourceEnvironment::AntigravityRpc,
            distro: None,
            label: "Antigravity Local RPC".into(),
            path_or_endpoint: "https://127.0.0.1:42100|token".into(),
            account_hint: None,
            active: true,
        };
        let snap = parse_antigravity_user_status_json(json, &src, vec![src.clone()], 200)
            .expect("should parse GetUserStatus");
        assert_eq!(snap.groups.len(), 2);
        assert!((snap.groups[0].weekly_window.as_ref().unwrap().remaining_percent - 72.0).abs() < 0.01);
        assert!((snap.groups[0].five_hour_window.as_ref().unwrap().remaining_percent - 89.0).abs() < 0.01);
        assert!((snap.groups[1].weekly_window.as_ref().unwrap().remaining_percent - 50.0).abs() < 0.01);
        assert!((snap.groups[1].five_hour_window.as_ref().unwrap().remaining_percent - 0.0).abs() < 0.01);
    }
}
