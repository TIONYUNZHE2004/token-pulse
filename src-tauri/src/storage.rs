use crate::models::{AppSettings, HistoryPoint, ProviderId, ProviderQuotaSnapshot};
use chrono::{Duration, Utc};
use rusqlite::{params, Connection};
use std::fs;
use std::path::{Path, PathBuf};

pub struct LocalStorage {
    base_dir: PathBuf,
}

impl LocalStorage {
    pub fn new(base_dir: PathBuf) -> Self {
        let _ = fs::create_dir_all(&base_dir);
        let storage = Self { base_dir };
        let _ = storage.init_history_db();
        storage
    }

    fn path(&self, name: &str) -> PathBuf {
        self.base_dir.join(name)
    }

    fn write_json_atomic<T: serde::Serialize>(&self, name: &str, value: &T) -> Result<(), String> {
        let target = self.path(name);
        let tmp = self.path(&format!("{name}.tmp"));
        let json = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
        fs::write(&tmp, json).map_err(|e| e.to_string())?;
        fs::rename(&tmp, &target).map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn load_settings(&self) -> AppSettings {
        fs::read_to_string(self.path("settings.json"))
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_default()
    }

    pub fn save_settings(&self, settings: &AppSettings) -> Result<(), String> {
        self.write_json_atomic("settings.json", settings)
    }

    pub fn load_cached_snapshots(&self) -> Vec<ProviderQuotaSnapshot> {
        fs::read_to_string(self.path("cache.json"))
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_else(default_provider_snapshots)
    }

    pub fn save_cached_snapshots(&self, snapshots: &[ProviderQuotaSnapshot]) -> Result<(), String> {
        self.write_json_atomic("cache.json", &snapshots)
    }

    fn init_history_db(&self) -> Result<(), String> {
        let conn = Connection::open(self.path("history.db")).map_err(|e| e.to_string())?;
        conn.execute(
            "CREATE TABLE IF NOT EXISTS quota_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp TEXT NOT NULL,
                provider_id TEXT NOT NULL,
                five_hour_remaining REAL,
                weekly_remaining REAL
            )",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_history_ts ON quota_history (timestamp)",
            [],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn append_history(&self, snapshots: &[ProviderQuotaSnapshot]) -> Result<(), String> {
        let conn = Connection::open(self.path("history.db")).map_err(|e| e.to_string())?;
        let now = Utc::now().to_rfc3339();
        for snap in snapshots {
            let first = match snap.groups.first() {
                Some(g) => g,
                None => continue,
            };
            let five_h = first.five_hour_window.as_ref().map(|w| w.remaining_percent);
            let weekly = first.weekly_window.as_ref().map(|w| w.remaining_percent);
            if five_h.is_none() && weekly.is_none() {
                continue;
            }
            conn.execute(
                "INSERT INTO quota_history (timestamp, provider_id, five_hour_remaining, weekly_remaining) VALUES (?1, ?2, ?3, ?4)",
                params![now, snap.provider_id.as_str(), five_h, weekly],
            )
            .map_err(|e| e.to_string())?;
        }
        let cutoff = (Utc::now() - Duration::days(30)).to_rfc3339();
        let _ = conn.execute("DELETE FROM quota_history WHERE timestamp < ?1", params![cutoff]);
        Ok(())
    }

    pub fn load_history(&self, days: i64) -> Vec<HistoryPoint> {
        let db_path = self.path("history.db");
        if !Path::new(&db_path).exists() {
            return Vec::new();
        }
        let Ok(conn) = Connection::open(db_path) else {
            return Vec::new();
        };
        let cutoff = (Utc::now() - Duration::days(days.clamp(1, 30))).to_rfc3339();
        let Ok(mut stmt) = conn.prepare(
            "SELECT timestamp, provider_id, five_hour_remaining, weekly_remaining
             FROM quota_history WHERE timestamp >= ?1 ORDER BY timestamp ASC",
        ) else {
            return Vec::new();
        };

        let rows = stmt
            .query_map(params![cutoff], |row| {
                let ts: String = row.get(0)?;
                let pid_str: String = row.get(1)?;
                let five_hour_remaining: Option<f64> = row.get(2)?;
                let weekly_remaining: Option<f64> = row.get(3)?;
                let provider_id = match pid_str.as_str() {
                    "antigravity" | "gemini" => ProviderId::Antigravity,
                    "claude" => ProviderId::Claude,
                    _ => ProviderId::Chatgpt,
                };
                Ok(HistoryPoint {
                    timestamp: ts,
                    provider_id,
                    five_hour_remaining,
                    weekly_remaining,
                })
            })
            .ok();

        match rows {
            Some(iter) => iter.filter_map(Result::ok).collect(),
            None => Vec::new(),
        }
    }
}

pub fn default_provider_snapshots() -> Vec<ProviderQuotaSnapshot> {
    vec![
        ProviderQuotaSnapshot::not_configured(
            ProviderId::Antigravity,
            "Install and sign in to Antigravity CLI (`agy`) on Windows or WSL2 to sync live quotas",
        ),
        ProviderQuotaSnapshot::not_configured(
            ProviderId::Claude,
            "Sign in with Claude Code (`claude`) on Windows or WSL2 to sync live quotas",
        ),
        ProviderQuotaSnapshot::not_configured(
            ProviderId::Chatgpt,
            "Sign in with Codex CLI (`codex login`) on Windows or WSL2 to sync live quotas",
        ),
    ]
}
