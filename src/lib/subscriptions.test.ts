import { describe, expect, it } from 'vitest';
import {
  addMonthsClamped,
  computeSubscriptionState,
  formatLocalDateIso,
} from './subscriptions';
import type { SubscriptionRecord } from '../types/models';

function makeSub(overrides: Partial<SubscriptionRecord> = {}): SubscriptionRecord {
  const now = '2026-12-06T00:00:00Z';
  return {
    id: 'sub-1',
    providerId: 'claude',
    planName: 'Claude Pro',
    accountLabel: 'Personal',
    status: 'active',
    billingCycle: 'monthly',
    customCycleDays: null,
    lifecycleMode: 'auto_renew',
    autoRollover: true,
    startDate: null,
    nextRenewalDate: '2026-12-09',
    planExpiryDate: null,
    alerts: {
      enabled: true,
      alertDaysBefore: 7,
      desktopNotification: true,
      lastNotifiedAt: null,
    },
    manageUrl: null,
    notes: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('subscription renewal & expiry math', () => {
  it('computes urgent renewal state strictly against local calendar midnight', () => {
    const today = new Date(2026, 11, 6, 23, 55, 0);
    const state = computeSubscriptionState(makeSub({ nextRenewalDate: '2026-12-09' }), today);
    expect(state.daysRemaining).toBe(3);
    expect(state.urgency).toBe('urgent');
    expect(state.effectiveDateType).toBe('renewal');
    expect(state.shortLabel).toBe('Renews in 3d');
  });

  it('gives precedence to planExpiryDate when sooner than nextRenewalDate', () => {
    const today = new Date(2026, 11, 6, 10, 0, 0);
    const state = computeSubscriptionState(
      makeSub({ nextRenewalDate: '2026-12-25', planExpiryDate: '2026-12-10' }),
      today
    );
    expect(state.effectiveDateType).toBe('expiry');
    expect(state.daysRemaining).toBe(4);
    expect(state.shortLabel).toBe('Expires in 4d');
  });

  it('clamps end-of-month renewal rollovers cleanly (Jan 31 -> Feb 28)', () => {
    const jan31 = new Date(2026, 0, 31);
    const next = addMonthsClamped(jan31, 1);
    expect(formatLocalDateIso(next)).toBe('2026-02-28');
  });
});
