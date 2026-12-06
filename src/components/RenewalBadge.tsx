import { CalendarClock } from 'lucide-react';
import { playKeyClick } from '../lib/sounds';
import type { ComputedSubscriptionState } from '../types/models';

interface RenewalBadgeProps {
  computed?: ComputedSubscriptionState;
  onClick?: () => void;
}

/** Tactile renewal / expiry pill — calm when far away, vermilion keycap when urgent. */
export function RenewalBadge({ computed, onClick }: RenewalBadgeProps) {
  const handle = (e: React.MouseEvent) => {
    e.stopPropagation();
    playKeyClick();
    onClick?.();
  };

  if (!computed || computed.urgency === 'unconfigured') {
    return (
      <button
        type="button"
        onClick={handle}
        className="nb-keycap h-7 px-2.5 rounded-full text-[12px] font-bold cursor-pointer shrink-0"
      >
        Set date
      </button>
    );
  }

  const urgent =
    computed.urgency === 'urgent' ||
    computed.urgency === 'due_today' ||
    computed.urgency === 'expired';
  const upcoming = computed.urgency === 'upcoming';

  if (urgent || upcoming) {
    return (
      <button
        type="button"
        onClick={handle}
        className="h-7 px-2.5 rounded-full inline-flex items-center gap-1.5 text-[12px] font-bold tabular-nums cursor-pointer shrink-0 text-white transition-transform active:translate-y-[2px]"
        style={{
          background: urgent ? 'var(--nb-vermilion)' : 'var(--nb-ring-warn)',
          boxShadow: `0 2px 0 ${urgent ? 'var(--nb-vermilion-lip)' : 'rgba(0,0,0,0.35)'}, inset 0 1px 0 rgba(255,255,255,0.3)`,
        }}
      >
        <CalendarClock className="w-3.5 h-3.5" />
        {computed.shortLabel}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handle}
      className="nb-well h-7 px-2.5 rounded-full inline-flex items-center gap-1.5 text-[12px] font-semibold tabular-nums nb-ink-muted cursor-pointer shrink-0"
    >
      <CalendarClock className="w-3.5 h-3.5" />
      {computed.shortLabel}
    </button>
  );
}
