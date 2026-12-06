import type {
  BillingCycle,
  ComputedSubscriptionState,
  RenewalUrgency,
  SubscriptionRecord,
} from '../types/models';

const MS_PER_DAY = 86_400_000;

/** Parses YYYY-MM-DD strictly in local calendar time (midnight) to avoid UTC off-by-one bugs. */
export function parseLocalDate(isoDate: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const dt = new Date(year, month - 1, day);
  if (dt.getFullYear() !== year || dt.getMonth() !== month - 1 || dt.getDate() !== day) {
    return null;
  }
  return dt;
}

export function formatLocalDateIso(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function localMidnight(now: Date = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}

export function addMonthsClamped(date: Date, months: number): Date {
  const targetYear = date.getFullYear() + Math.floor((date.getMonth() + months) / 12);
  const targetMonth = (((date.getMonth() + months) % 12) + 12) % 12;
  const lastDayOfTarget = new Date(targetYear, targetMonth + 1, 0).getDate();
  return new Date(targetYear, targetMonth, Math.min(date.getDate(), lastDayOfTarget));
}

export function advanceDateByCycle(
  date: Date,
  cycle: BillingCycle,
  customDays?: number | null
): Date | null {
  switch (cycle) {
    case 'monthly':
      return addMonthsClamped(date, 1);
    case 'quarterly':
      return addMonthsClamped(date, 3);
    case 'annual':
      return addMonthsClamped(date, 12);
    case 'custom_days': {
      const days = Math.max(1, customDays ?? 30);
      const next = new Date(date);
      next.setDate(next.getDate() + days);
      return next;
    }
    case 'one_time':
      return null;
  }
}

export function computeSubscriptionState(
  record: SubscriptionRecord,
  now: Date = new Date()
): ComputedSubscriptionState {
  const today = localMidnight(now);
  const renewalDate = record.nextRenewalDate ? parseLocalDate(record.nextRenewalDate) : null;
  const expiryDate = record.planExpiryDate ? parseLocalDate(record.planExpiryDate) : null;

  let effectiveDateObj: Date | null = null;
  let effectiveDateType: 'renewal' | 'expiry' | null = null;

  if (record.lifecycleMode === 'fixed_expiry') {
    if (expiryDate) {
      effectiveDateObj = expiryDate;
      effectiveDateType = 'expiry';
    } else if (renewalDate) {
      effectiveDateObj = renewalDate;
      effectiveDateType = 'expiry';
    }
  } else {
    if (expiryDate && (!renewalDate || expiryDate.getTime() <= renewalDate.getTime())) {
      effectiveDateObj = expiryDate;
      effectiveDateType = 'expiry';
    } else if (renewalDate) {
      effectiveDateObj = renewalDate;
      effectiveDateType = 'renewal';
    }
  }

  if (!effectiveDateObj || !effectiveDateType) {
    return {
      record,
      daysRemaining: null,
      effectiveDateType: null,
      effectiveDate: null,
      urgency: 'unconfigured',
      shortLabel: 'Set date',
    };
  }

  const daysRemaining = Math.round((effectiveDateObj.getTime() - today.getTime()) / MS_PER_DAY);
  const alertWindow = Math.max(1, record.alerts.alertDaysBefore || 7);

  let urgency: RenewalUrgency = 'ok';
  if (daysRemaining < 0) {
    urgency = 'expired';
  } else if (daysRemaining === 0) {
    urgency = 'due_today';
  } else if (daysRemaining <= 3) {
    urgency = 'urgent';
  } else if (daysRemaining <= alertWindow) {
    urgency = 'upcoming';
  }

  const verb = effectiveDateType === 'expiry' ? 'Expires' : 'Renews';
  let shortLabel: string;
  if (daysRemaining < 0) {
    const ago = Math.abs(daysRemaining);
    shortLabel = effectiveDateType === 'expiry' ? `Expired ${ago}d ago` : `Overdue ${ago}d`;
  } else if (daysRemaining === 0) {
    shortLabel = `${verb} today`;
  } else if (daysRemaining === 1) {
    shortLabel = `${verb} tomorrow`;
  } else {
    shortLabel = `${verb} in ${daysRemaining}d`;
  }

  return {
    record,
    daysRemaining,
    effectiveDateType,
    effectiveDate: formatLocalDateIso(effectiveDateObj),
    urgency,
    shortLabel,
  };
}

export function formatShortCalendarDate(isoDate: string | null): string {
  if (!isoDate) return 'Not set';
  const dt = parseLocalDate(isoDate);
  if (!dt) return isoDate;
  return dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}
