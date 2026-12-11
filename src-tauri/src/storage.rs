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
                weekly_remaining REAL,
                group_id TEXT
            )",
            [],
        )
        .map_err(|e| e.to_string())?;
        // Databases created before per-group history lack the group_id column.
        let has_group_id = conn
            .prepare("SELECT 1 FROM pragma_table_info('quota_history') WHERE name = 'group_id'")
            .and_then(|mut stmt| stmt.exists([]))
            .map_err(|e| e.to_string())?;
        if !has_group_id {
            conn.execute("ALTER TABLE quota_history ADD COLUMN group_id TEXT", [])
                .map_err(|e| e.to_string())?;
        }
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
        // Only live data is recorded: a stale snapshot repeats old numbers as if they were new.
        for snap in snapshots.iter().filter(|s| !s.stale) {
            for group in &snap.groups {
                let five_h = group.five_hour_window.as_ref().map(|w| w.remaining_percent);
                let weekly = group.weekly_window.as_ref().map(|w| w.remaining_percent);
                if five_h.is_none() && weekly.is_none() {
                    continue;
                }
                conn.execute(
                    "INSERT INTO quota_history (timestamp, provider_id, five_hour_remaining, weekly_remaining, group_id) VALUES (?1, ?2, ?3, ?4, ?5)",
                    params![now, snap.provider_id.as_str(), five_h, weekly, group.id],
                )
                .map_err(|e| e.to_string())?;
            }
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
        // One row per provider, group and UTC hour, keeping the lowest remaining value.
        // This keeps usage peaks and bounds the payload (~24 rows/day per group, not one per poll).
        let Ok(mut stmt) = conn.prepare(
            "SELECT MIN(timestamp), provider_id, MIN(five_hour_remaining), MIN(weekly_remaining), group_id
             FROM quota_history WHERE timestamp >= ?1
             GROUP BY provider_id, group_id, substr(timestamp, 1, 13)
             ORDER BY 1 ASC",
        ) else {
            return Vec::new();
        };

        let rows = stmt
            .query_map(params![cutoff], |row| {
                let ts: String = row.get(0)?;
                let pid_str: String = row.get(1)?;
                let five_hour_remaining: Option<f64> = row.get(2)?;
                let weekly_remaining: Option<f64> = row.get(3)?;
                let group_id: Option<String> = row.get(4)?;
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
                    group_id,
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::{QuotaGroup, QuotaWindow};
    use chrono::{DurationRound, TimeDelta};

    fn window(pct: f64) -> QuotaWindow {
        QuotaWindow {
            id: "w".into(),
            label: "w".into(),
            remaining_percent: pct,
            window_seconds: 18_000,
            resets_at: None,
            reset_in_seconds: None,
        }
    }

    fn snapshot(groups: &[(&str, f64)], stale: bool) -> ProviderQuotaSnapshot {
        let mut s = ProviderQuotaSnapshot::not_configured(ProviderId::Antigravity, "");
        s.stale = stale;
        s.groups = groups
            .iter()
            .map(|(id, pct)| QuotaGroup {
                id: id.to_string(),
                title: id.to_string(),
                weekly_window: None,
                five_hour_window: Some(window(*pct)),
            })
            .collect();
        s
    }

    fn temp_storage(name: &str) -> LocalStorage {
        let dir = std::env::temp_dir().join(format!("tokenpulse-test-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        LocalStorage::new(dir)
    }

    #[test]
    fn records_every_group_and_skips_stale_snapshots() {
        let storage = temp_storage("groups");
        storage
            .append_history(&[snapshot(&[("ag-gemini", 80.0), ("ag-claude-gpt", 40.0)], false)])
            .unwrap();
        storage
            .append_history(&[snapshot(&[("ag-gemini", 1.0)], true)])
            .unwrap();
        let mut groups: Vec<_> = storage
            .load_history(30)
            .into_iter()
            .map(|p| (p.group_id.unwrap(), p.five_hour_remaining.unwrap()))
            .collect();
        groups.sort_by(|a, b| a.0.cmp(&b.0));
        assert_eq!(
            groups,
            vec![("ag-claude-gpt".to_string(), 40.0), ("ag-gemini".to_string(), 80.0)]
        );
    }

    #[test]
    fn keeps_lowest_value_per_hour() {
        let storage = temp_storage("hourly");
        let hour = (Utc::now() - TimeDelta::hours(3))
            .duration_trunc(TimeDelta::hours(1))
            .unwrap();
        let conn = Connection::open(storage.path("history.db")).unwrap();
        for (minute, pct) in [(5, 70.0), (25, 30.0), (50, 60.0)] {
            let ts = (hour + TimeDelta::minutes(minute)).to_rfc3339();
            conn.execute(
                "INSERT INTO quota_history (timestamp, provider_id, five_hour_remaining, weekly_remaining, group_id) VALUES (?1, 'claude', ?2, NULL, 'claude-pro')",
                params![ts, pct],
            )
            .unwrap();
        }
        let rows = storage.load_history(30);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].five_hour_remaining, Some(30.0));
    }

    #[test]
    fn upgrades_history_db_created_without_group_id() {
        let dir = std::env::temp_dir().join(format!("tokenpulse-test-upgrade-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        Connection::open(dir.join("history.db"))
            .unwrap()
            .execute(
                "CREATE TABLE quota_history (id INTEGER PRIMARY KEY AUTOINCREMENT, timestamp TEXT NOT NULL, provider_id TEXT NOT NULL, five_hour_remaining REAL, weekly_remaining REAL)",
                [],
            )
            .unwrap();
        let storage = LocalStorage::new(dir);
        storage
            .append_history(&[snapshot(&[("ag-gemini", 55.0)], false)])
            .unwrap();
        let rows = storage.load_history(30);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].group_id.as_deref(), Some("ag-gemini"));
    }
}
