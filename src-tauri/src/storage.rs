use crate::models::{
    AppSettings, BillingCycle, HistoryPoint, LifecycleMode, ProviderId, ProviderQuotaSnapshot,
    SubscriptionAlerts, SubscriptionRecord, SubscriptionStatus,
};
use chrono::{Datelike, Duration, Local, NaiveDate, Utc};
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

    pub fn load_subscriptions(&self) -> Vec<SubscriptionRecord> {
        let mut records: Vec<SubscriptionRecord> = fs::read_to_string(self.path("subscriptions.json"))
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_else(default_subscriptions);

        let today = Local::now().date_naive();
        let mut changed = false;
        for rec in &mut records {
            if apply_auto_rollover(rec, today) {
                changed = true;
            }
        }
        if changed || !self.path("subscriptions.json").exists() {
            let _ = self.save_subscriptions(&records);
        }
        records
    }

    pub fn save_subscriptions(&self, records: &[SubscriptionRecord]) -> Result<(), String> {
        self.write_json_atomic("subscriptions.json", &records)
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

pub fn default_subscriptions() -> Vec<SubscriptionRecord> {
    let now = Utc::now().to_rfc3339();
    vec![
        SubscriptionRecord {
            id: "sub-antigravity-pro".into(),
            provider_id: ProviderId::Antigravity,
            plan_name: "Google AI".into(),
            account_label: Some("Antigravity (Plus / Pro / Ultra)".into()),
            status: SubscriptionStatus::Active,
            billing_cycle: BillingCycle::Monthly,
            custom_cycle_days: None,
            lifecycle_mode: LifecycleMode::AutoRenew,
            auto_rollover: true,
            start_date: None,
            next_renewal_date: None,
            plan_expiry_date: None,
            alerts: SubscriptionAlerts {
                enabled: true,
                alert_days_before: 7,
                desktop_notification: true,
                last_notified_at: None,
            },
            manage_url: Some("https://one.google.com/settings".into()),
            notes: None,
            created_at: now.clone(),
            updated_at: now.clone(),
        },
        SubscriptionRecord {
            id: "sub-claude-pro".into(),
            provider_id: ProviderId::Claude,
            plan_name: "Claude".into(),
            account_label: Some("Pro / Max / Team".into()),
            status: SubscriptionStatus::Active,
            billing_cycle: BillingCycle::Monthly,
            custom_cycle_days: None,
            lifecycle_mode: LifecycleMode::AutoRenew,
            auto_rollover: true,
            start_date: None,
            next_renewal_date: None,
            plan_expiry_date: None,
            alerts: SubscriptionAlerts {
                enabled: true,
                alert_days_before: 7,
                desktop_notification: true,
                last_notified_at: None,
            },
            manage_url: Some("https://claude.ai/settings/billing".into()),
            notes: None,
            created_at: now.clone(),
            updated_at: now.clone(),
        },
        SubscriptionRecord {
            id: "sub-chatgpt-team".into(),
            provider_id: ProviderId::Chatgpt,
            plan_name: "ChatGPT".into(),
            account_label: Some("Plus / Pro / Team".into()),
            status: SubscriptionStatus::Active,
            billing_cycle: BillingCycle::Monthly,
            custom_cycle_days: None,
            lifecycle_mode: LifecycleMode::AutoRenew,
            auto_rollover: true,
            start_date: None,
            next_renewal_date: None,
            plan_expiry_date: None,
            alerts: SubscriptionAlerts {
                enabled: true,
                alert_days_before: 7,
                desktop_notification: true,
                last_notified_at: None,
            },
            manage_url: Some("https://chatgpt.com/#settings/Subscription".into()),
            notes: None,
            created_at: now.clone(),
            updated_at: now,
        },
    ]
}

pub fn add_months_clamped(date: NaiveDate, months: u32) -> NaiveDate {
    let total_months = date.year() * 12 + (date.month() as i32 - 1) + months as i32;
    let target_year = total_months.div_euclid(12);
    let target_month = (total_months.rem_euclid(12) + 1) as u32;
    let last_day = days_in_month(target_year, target_month);
    let target_day = date.day().min(last_day);
    NaiveDate::from_ymd_opt(target_year, target_month, target_day).unwrap_or(date)
}

fn days_in_month(year: i32, month: u32) -> u32 {
    let (next_year, next_month) = if month == 12 {
        (year + 1, 1)
    } else {
        (year, month + 1)
    };
    let first_next = NaiveDate::from_ymd_opt(next_year, next_month, 1).unwrap();
    (first_next - Duration::days(1)).day()
}

pub fn advance_date_by_cycle(
    date: NaiveDate,
    cycle: &BillingCycle,
    custom_days: Option<u32>,
) -> Option<NaiveDate> {
    match cycle {
        BillingCycle::Monthly => Some(add_months_clamped(date, 1)),
        BillingCycle::Quarterly => Some(add_months_clamped(date, 3)),
        BillingCycle::Annual => Some(add_months_clamped(date, 12)),
        BillingCycle::CustomDays => {
            let days = custom_days.unwrap_or(30).max(1) as i64;
            Some(date + Duration::days(days))
        }
        BillingCycle::OneTime => None,
    }
}

pub fn apply_auto_rollover(rec: &mut SubscriptionRecord, today: NaiveDate) -> bool {
    if rec.status != SubscriptionStatus::Active
        || !rec.auto_rollover
        || rec.lifecycle_mode != LifecycleMode::AutoRenew
    {
        return false;
    }
    let Some(ref raw) = rec.next_renewal_date else {
        return false;
    };
    let Ok(mut date) = NaiveDate::parse_from_str(raw, "%Y-%m-%d") else {
        return false;
    };
    if date >= today {
        return false;
    }
    let mut rolled = false;
    while date < today {
        match advance_date_by_cycle(date, &rec.billing_cycle, rec.custom_cycle_days) {
            Some(next) if next > date => {
                date = next;
                rolled = true;
            }
            _ => break,
        }
    }
    if rolled {
        rec.next_renewal_date = Some(date.format("%Y-%m-%d").to_string());
        rec.updated_at = Utc::now().to_rfc3339();
    }
    rolled
}
