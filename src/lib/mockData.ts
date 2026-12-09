import type { AppStatePayload, HistoryPoint } from '../types/models';
import { formatLocalDateIso } from './subscriptions';

function isoOffsetFromNow(secondsOffset: number): string {
  return new Date(Date.now() + secondsOffset * 1000).toISOString();
}

function localDateDaysFromNow(daysOffset: number): string {
  const dt = new Date();
  dt.setDate(dt.getDate() + daysOffset);
  return formatLocalDateIso(dt);
}

function generateSampleHistory(): HistoryPoint[] {
  const points: HistoryPoint[] = [];
  const now = Date.now();
  for (let i = 6; i >= 0; i--) {
    const ts = new Date(now - i * 86400 * 1000).toISOString();
    points.push(
      {
        timestamp: ts,
        providerId: 'antigravity',
        fiveHourRemaining: Math.round(56 + Math.sin(i) * 18),
        weeklyRemaining: Math.round(98 - (6 - i) * 1.5),
      },
      {
        timestamp: ts,
        providerId: 'claude',
        fiveHourRemaining: Math.round(48 + Math.cos(i) * 24),
        weeklyRemaining: Math.round(92 - (6 - i) * 8),
      },
      {
        timestamp: ts,
        providerId: 'chatgpt',
        fiveHourRemaining: Math.round(78 + Math.sin(i + 1) * 14),
        weeklyRemaining: Math.round(95 - (6 - i) * 5),
      }
    );
  }
  return points;
}

export function createInitialMockState(): AppStatePayload {
  const nowIso = new Date().toISOString();
  return {
    isSampleData: true,
    providers: [
      {
        providerId: 'antigravity',
        displayName: 'Google AI',
        planBadge: 'Antigravity',
        status: 'connected',
        sourceEnv: 'wsl2',
        sourceLabel: 'WSL2 (Ubuntu) · Antigravity CLI (agy)',
        accountLabel: 'you@example.com',
        groups: [
          {
            id: 'ag-gemini',
            title: 'Gemini Models',
            weeklyWindow: {
              id: 'ag-gemini-weekly',
              label: 'Weekly Limit Remaining',
              remainingPercent: 89,
              windowSeconds: 7 * 24 * 3600,
              resetsAt: isoOffsetFromNow(6 * 86400 + 23 * 3600),
              resetInSeconds: 6 * 86400 + 23 * 3600,
            },
            fiveHourWindow: {
              id: 'ag-gemini-5h',
              label: '5-Hour Limit Remaining',
              remainingPercent: 56,
              windowSeconds: 5 * 3600,
              resetsAt: isoOffsetFromNow(4 * 3600 + 37 * 60),
              resetInSeconds: 4 * 3600 + 37 * 60,
            },
          },
          {
            id: 'ag-claude-gpt',
            title: 'Claude & GPT Models',
            weeklyWindow: {
              id: 'ag-other-weekly',
              label: 'Weekly Limit Remaining',
              remainingPercent: 100,
              windowSeconds: 7 * 24 * 3600,
              resetsAt: null,
              resetInSeconds: null,
            },
            fiveHourWindow: {
              id: 'ag-other-5h',
              label: '5-Hour Limit Remaining',
              remainingPercent: 100,
              windowSeconds: 5 * 3600,
              resetsAt: null,
              resetInSeconds: null,
            },
          },
        ],
        lastSyncedAt: isoOffsetFromNow(-12),
        stale: false,
        lastError: null,
        httpStatus: 200,
        discoveredSources: [
          {
            id: 'antigravity:agy:wsl:Ubuntu:user',
            providerId: 'antigravity',
            environment: 'wsl2',
            distro: 'Ubuntu',
            label: 'WSL2 (Ubuntu) · Antigravity CLI (agy)',
            pathOrEndpoint: '/home/<user>/.local/bin/agy',
            accountHint: 'you@example.com',
            active: true,
          },
          {
            id: 'antigravity:agy:native',
            providerId: 'antigravity',
            environment: 'windows_native',
            distro: null,
            label: 'Win11 · Antigravity CLI (agy)',
            pathOrEndpoint: '%LOCALAPPDATA%\\agy\\bin\\agy.exe',
            accountHint: 'you@example.com',
            active: false,
          },
        ],
      },
      {
        providerId: 'claude',
        displayName: 'Claude',
        planBadge: 'Pro',
        status: 'connected',
        sourceEnv: 'wsl2',
        sourceLabel: 'WSL2 (Ubuntu) · Claude Code',
        accountLabel: 'you@example.com',
        groups: [
          {
            id: 'claude-pro',
            title: 'Claude Subscription',
            weeklyWindow: {
              id: 'claude-weekly',
              label: 'Weekly Limit Remaining',
              remainingPercent: 62,
              windowSeconds: 7 * 24 * 3600,
              resetsAt: isoOffsetFromNow(3 * 86400 + 6 * 3600),
              resetInSeconds: 3 * 86400 + 6 * 3600,
            },
            fiveHourWindow: {
              id: 'claude-5h',
              label: '5-Hour Limit Remaining',
              remainingPercent: 24,
              windowSeconds: 5 * 3600,
              resetsAt: isoOffsetFromNow(1 * 3600 + 48 * 60),
              resetInSeconds: 1 * 3600 + 48 * 60,
            },
          },
        ],
        lastSyncedAt: isoOffsetFromNow(-12),
        stale: false,
        lastError: null,
        httpStatus: 200,
        discoveredSources: [
          {
            id: 'claude:wsl:Ubuntu:user',
            providerId: 'claude',
            environment: 'wsl2',
            distro: 'Ubuntu',
            label: 'WSL2 (Ubuntu) · Claude Code CLI',
            pathOrEndpoint: '\\\\wsl.localhost\\Ubuntu\\home\\<user>\\.claude\\.credentials.json',
            accountHint: 'Pro',
            active: true,
          },
        ],
      },
      {
        providerId: 'chatgpt',
        displayName: 'ChatGPT',
        planBadge: 'Business Team',
        status: 'connected',
        sourceEnv: 'wsl2',
        sourceLabel: 'WSL2 (Ubuntu) · Codex CLI',
        accountLabel: 'team@company.com',
        groups: [
          {
            id: 'chatgpt-team',
            title: 'Business Team Subscription',
            weeklyWindow: {
              id: 'chatgpt-weekly',
              label: 'Weekly Limit Remaining',
              remainingPercent: 74,
              windowSeconds: 7 * 24 * 3600,
              resetsAt: isoOffsetFromNow(4 * 86400 + 11 * 3600),
              resetInSeconds: 4 * 86400 + 11 * 3600,
            },
            fiveHourWindow: {
              id: 'chatgpt-5h',
              label: '5-Hour Limit Remaining',
              remainingPercent: 86,
              windowSeconds: 5 * 3600,
              resetsAt: isoOffsetFromNow(4 * 3600 + 15 * 60),
              resetInSeconds: 4 * 3600 + 15 * 60,
            },
          },
        ],
        lastSyncedAt: isoOffsetFromNow(-12),
        stale: false,
        lastError: null,
        httpStatus: 200,
        discoveredSources: [
          {
            id: 'chatgpt:wsl:Ubuntu:user',
            providerId: 'chatgpt',
            environment: 'wsl2',
            distro: 'Ubuntu',
            label: 'WSL2 (Ubuntu) · Codex CLI',
            pathOrEndpoint: '\\\\wsl.localhost\\Ubuntu\\home\\<user>\\.codex\\auth.json',
            accountHint: 'Team Workspace',
            active: true,
          },
        ],
      },
    ],
    subscriptions: [
      {
        id: 'sub-antigravity-pro',
        providerId: 'antigravity',
        planName: 'Google AI',
        accountLabel: 'Antigravity (Plus / Pro / Ultra)',
        status: 'active',
        billingCycle: 'monthly',
        customCycleDays: null,
        lifecycleMode: 'auto_renew',
        autoRollover: true,
        startDate: '2026-01-18',
        nextRenewalDate: localDateDaysFromNow(12),
        planExpiryDate: null,
        alerts: {
          enabled: true,
          alertDaysBefore: 7,
          desktopNotification: true,
          lastNotifiedAt: null,
        },
        manageUrl: 'https://one.google.com/settings',
        notes: 'Includes Gemini + Claude & GPT model pools inside Antigravity',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'sub-claude-pro',
        providerId: 'claude',
        planName: 'Claude Pro',
        accountLabel: 'Personal',
        status: 'active',
        billingCycle: 'monthly',
        customCycleDays: null,
        lifecycleMode: 'auto_renew',
        autoRollover: true,
        startDate: '2026-02-09',
        nextRenewalDate: localDateDaysFromNow(3),
        planExpiryDate: null,
        alerts: {
          enabled: true,
          alertDaysBefore: 7,
          desktopNotification: true,
          lastNotifiedAt: null,
        },
        manageUrl: 'https://claude.ai/settings/billing',
        notes: 'Shared across Web, Claude Desktop, and Claude Code',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
      {
        id: 'sub-chatgpt-team',
        providerId: 'chatgpt',
        planName: 'ChatGPT Business Team',
        accountLabel: 'Team Workspace',
        status: 'active',
        billingCycle: 'monthly',
        customCycleDays: null,
        lifecycleMode: 'auto_renew',
        autoRollover: true,
        startDate: '2026-03-27',
        nextRenewalDate: localDateDaysFromNow(21),
        planExpiryDate: localDateDaysFromNow(145),
        alerts: {
          enabled: true,
          alertDaysBefore: 7,
          desktopNotification: true,
          lastNotifiedAt: null,
        },
        manageUrl: 'https://chatgpt.com/#settings/Subscription',
        notes: 'Business Team workspace subscription',
        createdAt: nowIso,
        updatedAt: nowIso,
      },
    ],
    history: generateSampleHistory(),
    settings: {
      pollIntervalSeconds: 180,
      pauseWhenIdle: true,
      notifyLowQuota: true,
      notifyRenewals: true,
      launchAtLogin: true,
      skin: 'graphite',
      soundEnabled: false,
      widgetMode: 'desktop',
      widgetOpacity: 78,
      widgetLocked: false,
      widgetClickThrough: false,
      widgetX: null,
      widgetY: null,
      selectedSources: {},
    },
    backdropMode: 'acrylic',
    popoverPinned: false,
    lastUpdatedAt: nowIso,
  };
}
