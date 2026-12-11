import type { QuotaWindow } from '../types/models';

export type QuotaHealth = 'healthy' | 'warning' | 'critical';

export function computeSecondsRemaining(window: QuotaWindow, nowMs: number = Date.now()): number | null {
  if (window.resetsAt) {
    const target = Date.parse(window.resetsAt);
    if (!Number.isNaN(target)) {
      return Math.max(0, Math.floor((target - nowMs) / 1000));
    }
  }
  if (typeof window.resetInSeconds === 'number') {
    return Math.max(0, Math.floor(window.resetInSeconds));
  }
  return null;
}

export function formatDurationCompact(seconds: number): string {
  if (seconds <= 0) return 'now';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const mins = Math.floor((seconds % 3600) / 60);

  if (days >= 1) {
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
  if (hours >= 1) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
  }
  return `${Math.max(1, mins)}m`;
}

/**
 * Remaining-% for display: rounded down, so it never overstates what is left
 * (99.6 -> 99, 14.6 -> 14, matching the "<15%" alert), except that a sliver
 * above zero shows as 1 rather than reading as empty (0.4 -> 1).
 */
export function displayPercent(raw: number): number {
  const p = Math.max(0, Math.min(100, raw));
  if (p > 0 && p < 1) return 1;
  return Math.floor(p);
}

export function formatRefreshSentence(window: QuotaWindow, nowMs: number = Date.now()): string | null {
  if (window.remainingPercent >= 100) return null;
  const secs = computeSecondsRemaining(window, nowMs);
  if (secs === null) return null;
  if (secs <= 60) return 'Refreshes in < 1m';
  return `Refreshes in ${formatDurationCompact(secs)}`;
}

export function getQuotaHealth(remainingPercent: number): QuotaHealth {
  // Same thresholds as the "Low quota alert (<15%)" setting, applied to the exact value.
  const pct = Math.max(0, Math.min(100, remainingPercent));
  if (pct < 15) return 'critical';
  if (pct < 35) return 'warning';
  return 'healthy';
}

export function formatRelativeAge(iso?: string | null, nowMs: number = Date.now()): string {
  if (!iso) return 'Not synced';
  const ts = Date.parse(iso);
  if (Number.isNaN(ts)) return 'Not synced';
  const diffSec = Math.max(0, Math.floor((nowMs - ts) / 1000));
  if (diffSec < 15) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ago`;
}
