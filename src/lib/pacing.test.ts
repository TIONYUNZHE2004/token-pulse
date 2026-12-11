import { describe, expect, it } from 'vitest';
import {
  formatDurationCompact,
  formatRefreshSentence,
  displayPercent,
  getQuotaHealth,
} from './pacing';
import type { QuotaWindow } from '../types/models';

describe('quota remaining & refresh formatting', () => {
  it('classifies remaining health thresholds cleanly', () => {
    expect(getQuotaHealth(89)).toBe('healthy');
    expect(getQuotaHealth(24)).toBe('warning');
    expect(getQuotaHealth(12)).toBe('critical');
    expect(getQuotaHealth(14.9)).toBe('critical');
    expect(getQuotaHealth(15)).toBe('warning');
    expect(getQuotaHealth(35)).toBe('healthy');
  });

  it('omits refresh text when quota is 100% remaining', () => {
    const nowMs = Date.parse('2026-12-06T12:00:00Z');
    const win: QuotaWindow = {
      id: 'ag-other-weekly',
      label: 'Weekly Limit Remaining',
      remainingPercent: 100,
      windowSeconds: 7 * 24 * 3600,
      resetsAt: '2026-12-13T12:00:00Z',
    };
    expect(formatRefreshSentence(win, nowMs)).toBeNull();
  });

  it('formats refresh countdown cleanly when partially used', () => {
    const nowMs = Date.parse('2026-12-06T12:00:00Z');
    const win: QuotaWindow = {
      id: 'ag-gemini-5h',
      label: '5-Hour Limit Remaining',
      remainingPercent: 56,
      windowSeconds: 5 * 3600,
      resetsAt: '2026-12-06T16:37:00Z',
    };
    expect(formatRefreshSentence(win, nowMs)).toBe('Refreshes in 4h 37m');
  });

  it('formats durations cleanly across days, hours, and minutes', () => {
    expect(formatDurationCompact(0)).toBe('now');
    expect(formatDurationCompact(180)).toBe('3m');
    expect(formatDurationCompact(4 * 3600 + 37 * 60)).toBe('4h 37m');
    expect(formatDurationCompact(6 * 86400 + 23 * 3600)).toBe('6d 23h');
  });
});

describe('displayPercent', () => {
  it('rounds down but keeps slivers visible', () => {
    expect(displayPercent(99.6)).toBe(99);
    expect(displayPercent(100)).toBe(100);
    expect(displayPercent(0.4)).toBe(1);
    expect(displayPercent(0)).toBe(0);
    expect(displayPercent(66.895)).toBe(66);
    expect(displayPercent(14.6)).toBe(14);
    expect(displayPercent(120)).toBe(100);
  });
});
