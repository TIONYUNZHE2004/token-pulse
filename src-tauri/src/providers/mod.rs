pub mod chatgpt;
pub mod claude;
pub mod google;

use crate::models::{DiscoveredSource, ProviderId, ProviderQuotaSnapshot, SourceEnvironment};
use crate::wsl::WslHomeDir;
use async_trait::async_trait;
use std::path::PathBuf;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum ProviderError {
    #[error("Not configured: {0}")]
    NotConfigured(String),
    #[error("Authentication expired or invalid: {0}")]
    AuthExpired(String),
    #[error("Rate limited (retry after {retry_after_secs:?}s): {message}")]
    RateLimited {
        retry_after_secs: Option<u64>,
        message: String,
    },
    #[error("Network error: {0}")]
    Network(String),
    #[error("Response parse error: {0}")]
    Parse(String),
}

#[derive(Debug, Clone)]
pub struct DiscoveryContext {
    pub native_home: Option<PathBuf>,
    pub app_data_dir: Option<PathBuf>,
    pub wsl_homes: Vec<WslHomeDir>,
    pub http_client: reqwest::Client,
}

impl DiscoveryContext {
    pub fn native_env(&self) -> SourceEnvironment {
        #[cfg(target_os = "windows")]
        {
            SourceEnvironment::WindowsNative
        }
        #[cfg(not(target_os = "windows"))]
        {
            SourceEnvironment::LinuxNative
        }
    }
}

#[async_trait]
pub trait ProviderAdapter: Send + Sync {
    fn id(&self) -> ProviderId;
    async fn discover_sources(&self, ctx: &DiscoveryContext) -> Vec<DiscoveredSource>;
    async fn fetch_quota(
        &self,
        ctx: &DiscoveryContext,
        source: &DiscoveredSource,
        all_sources: Vec<DiscoveredSource>,
    ) -> Result<ProviderQuotaSnapshot, ProviderError>;
}

/// Picks the user-selected source if available, otherwise prefers native then WSL2.
#[allow(dead_code)]
pub fn select_preferred_source<'a>(
    sources: &'a [DiscoveredSource],
    preferred_id: Option<&str>,
) -> Option<&'a DiscoveredSource> {
    if let Some(pref) = preferred_id {
        if let Some(found) = sources.iter().find(|s| s.id == pref) {
            return Some(found);
        }
    }
    sources.first()
}

pub fn parse_retry_after(headers: &reqwest::header::HeaderMap) -> Option<u64> {
    headers
        .get(reqwest::header::RETRY_AFTER)
        .and_then(|v| v.to_str().ok())
        .and_then(|s| s.trim().parse::<u64>().ok())
}
