import { useAnimatedNumber } from '../lib/useAnimatedNumber';
import { computeSecondsRemaining, displayPercent, formatDurationCompact, getQuotaHealth } from '../lib/pacing';
import type { QuotaWindow } from '../types/models';
import { Interactive3DStage } from './NotBoringPrimitives';

const HEALTH_VAR = {
  healthy: 'var(--nb-ring-healthy)',
  warning: 'var(--nb-ring-warn)',
  critical: 'var(--nb-ring-critical)',
};

/** Machined circular gauge: recessed groove + chunky rounded arc + glowing end bead (+ optional dial ticks). */
export function QuotaDial({
  percent,
  size = 40,
  stale = false,
  ticks = false,
  healthPercent,
}: {
  percent: number;
  size?: number;
  stale?: boolean;
  ticks?: boolean;
  /** Exact remaining % for the colour; `percent` may be rounded or mid-animation. */
  healthPercent?: number;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  const stroke = size >= 64 ? 6.5 : 4.5;
  const tickSpace = ticks ? size * 0.095 : 0;
  const r = size / 2 - stroke / 2 - tickSpace - 0.5;
  const c = size / 2;
  const circumference = 2 * Math.PI * r;
  const offset = circumference * (1 - clamped / 100);
  const color = stale ? 'var(--nb-ink-subtle)' : HEALTH_VAR[getQuotaHealth(healthPercent ?? clamped)];

  const endAngle = (clamped / 100) * 2 * Math.PI - Math.PI / 2;
  const beadX = c + r * Math.cos(endAngle);
  const beadY = c + r * Math.sin(endAngle);

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0" aria-hidden="true">
      {ticks &&
        Array.from({ length: 24 }).map((_, i) => {
          const a = (i / 24) * 2 * Math.PI - Math.PI / 2;
          const major = i % 6 === 0;
          const outer = size / 2 - 1;
          const inner = outer - (major ? tickSpace * 0.85 : tickSpace * 0.5);
          return (
            <line
              key={i}
              x1={c + inner * Math.cos(a)}
              y1={c + inner * Math.sin(a)}
              x2={c + outer * Math.cos(a)}
              y2={c + outer * Math.sin(a)}
              strokeWidth={major ? 1.5 : 1}
              strokeLinecap="round"
              style={{ stroke: 'var(--nb-ink-subtle)', opacity: major ? 0.78 : 0.42 }}
            />
          );
        })}

      {/* Recessed groove */}
      <circle cx={c} cy={c} r={r} fill="none" strokeWidth={stroke + 1.5} style={{ stroke: 'var(--nb-chassis)' }} />
      <circle cx={c} cy={c} r={r} fill="none" strokeWidth={stroke} style={{ stroke: 'var(--nb-ring-track)' }} />

      {/* Progress arc */}
      {clamped > 0 && (
        <circle
          cx={c}
          cy={c}
          r={r}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          transform={`rotate(-90 ${c} ${c})`}
          style={{ stroke: color }}
        />
      )}

      {/* Glowing end bead */}
      {clamped > 2 && clamped < 100 && !stale && (
        <circle cx={beadX} cy={beadY} r={stroke * 0.32} fill="#FFFFFF" opacity={0.92} />
      )}
    </svg>
  );
}

function windowShortLabel(w: QuotaWindow): string {
  return w.windowSeconds <= 86_400 ? '5-Hour' : 'Weekly';
}

/** Container-responsive Bento quota tile: impossible for dial and text to collide at any width. */
export function QuotaTile({
  window: quotaWindow,
  variant = 'compact',
  stale = false,
  nowMs = Date.now(),
}: {
  window: QuotaWindow;
  variant?: 'compact' | 'expanded';
  stale?: boolean;
  nowMs?: number;
}) {
  const target = displayPercent(quotaWindow.remainingPercent);
  const animated = useAnimatedNumber(target);
  const shown = Math.round(animated);
  const empty = quotaWindow.remainingPercent <= 0;
  const full = quotaWindow.remainingPercent >= 100;
  const secs = computeSecondsRemaining(quotaWindow, nowMs);
  const countdown = full
    ? null
    : secs === null
      ? null
      : secs <= 60
        ? '< 1m'
        : formatDurationCompact(secs);

  const refreshLine = full
    ? 'Fully charged'
    : secs === 0
      ? 'Refreshing now'
      : countdown
        ? `Refreshes in ${countdown}`
        : 'Waiting for reset';

  if (variant === 'expanded') {
    return (
      <div className="@container nb-well rounded-[18px] p-4 sm:p-5">
        <div className="flex flex-col @[240px]:flex-row @[240px]:items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="nb-label whitespace-nowrap">{windowShortLabel(quotaWindow)} limit</div>
            <div
              className={`mt-1.5 text-[46px] @[280px]:text-[52px] tabular-nums whitespace-nowrap ${
                empty ? 'nb-hero-digit-debossed' : 'nb-hero-digit'
              }`}
            >
              {shown}
              <span className="text-[24px] @[280px]:text-[28px] ml-0.5">%</span>
            </div>
            <div
              className="mt-1.5 text-[12.5px] font-medium tabular-nums whitespace-nowrap"
              style={{ color: empty ? 'var(--nb-vermilion)' : 'var(--nb-ink-muted)' }}
            >
              {refreshLine}
            </div>
          </div>

          <Interactive3DStage className="shrink-0 self-end @[240px]:self-center cursor-grab">
            <QuotaDial percent={animated} size={76} stale={stale} ticks healthPercent={quotaWindow.remainingPercent} />
          </Interactive3DStage>
        </div>
      </div>
    );
  }

  return (
    <div className="nb-well rounded-[14px] px-3 py-2.5 flex items-center justify-between gap-2">
      <div className="min-w-0">
        <div className="nb-label whitespace-nowrap">{windowShortLabel(quotaWindow)}</div>
        <div
          className={`text-[30px] tabular-nums whitespace-nowrap ${
            empty ? 'nb-hero-digit-debossed' : 'nb-hero-digit'
          }`}
        >
          {shown}
          <span className="text-[17px] ml-0.5">%</span>
        </div>
        <div
          className="font-mono text-[11px] font-medium tabular-nums whitespace-nowrap mt-0.5"
          style={{ color: empty ? 'var(--nb-vermilion)' : 'var(--nb-ink-subtle)' }}
        >
          {full ? 'FULL' : secs === 0 ? '↻ NOW' : countdown ? `↻ ${countdown}` : '—'}
        </div>
      </div>
      <QuotaDial percent={animated} size={40} stale={stale} healthPercent={quotaWindow.remainingPercent} />
    </div>
  );
}
