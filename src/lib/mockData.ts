import type { AppStatePayload, HistoryPoint } from '../types/models';

function isoOffsetFromNow(secondsOffset: number): string {
  return new Date(Date.now() + secondsOffset * 1000).toISOString();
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
        planBadge: 'Plus',
        status: 'connected',
        sourceEnv: 'wsl2',
        sourceLabel: 'WSL2 (Ubuntu) · Codex CLI',
        accountLabel: 'you@example.com',
        groups: [
          {
            id: 'chatgpt-plan',
            title: 'ChatGPT Plan',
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
    history: generateSampleHistory(),
    settings: {
      pollIntervalSeconds: 180,
      notifyLowQuota: true,
      launchAtLogin: false,
      skin: 'graphite',
      soundEnabled: false,
      widgetMode: 'desktop',
      widgetOpacity: 78,
      widgetLocked: false,
      widgetClickThrough: false,
      widgetX: null,
      widgetY: null,
      widgetDocked: false,
      widgetEdgeAutohide: true,
      selectedSources: {},
    },
    backdropMode: 'acrylic',
    popoverPinned: false,
    lastUpdatedAt: nowIso,
  };
}
