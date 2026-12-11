import { useMemo, useState } from 'react';
import type { HistoryPoint, ProviderId } from '../types/models';

/** History is kept for 30 days, so 5 weeks covers every recorded day. Keep in sync with the grid classes. */
const WEEKS = 5;
const DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const LEVEL_TEXT = ['No recorded usage', 'Light usage', 'Moderate usage', 'Heavy usage'];

interface CalendarDayCell {
  iso: string;
  label: string;
  weekday: string;
  level: 0 | 1 | 2 | 3;
  isToday: boolean;
  isFuture: boolean;
}

interface CalendarWeek {
  monthLabel: string | null;
  days: CalendarDayCell[];
}

function toIsoLocal(dt: Date): string {
  const y = dt.getFullYear();
  const m = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function buildCalendarWeeks(
  history: HistoryPoint[],
  filter: 'all' | ProviderId,
  isSampleData: boolean,
  weeksCount = WEEKS
): CalendarWeek[] {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayIso = toIsoLocal(today);

  // Build real intensity map from recorded history (lower remaining % = heavier usage)
  const historyLevels = new Map<string, 0 | 1 | 2 | 3>();
  for (const pt of history) {
    if (filter !== 'all' && pt.providerId !== filter) continue;
    const dt = new Date(pt.timestamp);
    if (Number.isNaN(dt.getTime())) continue;
    const iso = toIsoLocal(dt);
    const remaining = pt.fiveHourRemaining ?? pt.weeklyRemaining;
    if (typeof remaining !== 'number') continue;
    const used = 100 - remaining;
    const lvl: 0 | 1 | 2 | 3 = used >= 65 ? 3 : used >= 35 ? 2 : used >= 10 ? 1 : 0;
    const prev = historyLevels.get(iso) ?? 0;
    if (lvl > prev) historyLevels.set(iso, lvl);
  }

  // Monday-based weekday index (Mon = 0, Sun = 6)
  const todayDow = (today.getDay() + 6) % 7;
  const startOfCurrentWeek = new Date(today);
  startOfCurrentWeek.setDate(today.getDate() - todayDow);

  const firstMonday = new Date(startOfCurrentWeek);
  firstMonday.setDate(startOfCurrentWeek.getDate() - (weeksCount - 1) * 7);

  const seed =
    filter === 'antigravity' ? 1 : filter === 'claude' ? 2 : filter === 'chatgpt' ? 3 : 4;

  const weeks: CalendarWeek[] = [];
  let lastMonth = -1;

  for (let w = 0; w < weeksCount; w++) {
    const days: CalendarDayCell[] = [];
    let monthLabel: string | null = null;

    for (let d = 0; d < 7; d++) {
      const cellDate = new Date(firstMonday);
      cellDate.setDate(firstMonday.getDate() + w * 7 + d);
      const iso = toIsoLocal(cellDate);
      const isFuture = cellDate.getTime() > today.getTime();
      const isToday = iso === todayIso;

      if (d === 0 || cellDate.getDate() <= 7) {
        const m = cellDate.getMonth();
        if (m !== lastMonth) {
          monthLabel = cellDate.toLocaleDateString(undefined, { month: 'short' });
          lastMonth = m;
        }
      }

      let level: 0 | 1 | 2 | 3 = 0;
      if (!isFuture) {
        if (historyLevels.has(iso)) {
          level = historyLevels.get(iso)!;
        } else if (isSampleData) {
          // Deterministic sample pattern only in browser demo mode
          const wave = Math.abs(Math.sin((w * 7 + d + 1) * 0.67 + seed * 1.7));
          level = wave > 0.74 ? 3 : wave > 0.46 ? 2 : wave > 0.22 ? 1 : 0;
        }
      }

      days.push({
        iso,
        label: cellDate.toLocaleDateString(undefined, {
          month: 'short',
          day: 'numeric',
          year: 'numeric',
        }),
        weekday: DAY_LABELS[d],
        level,
        isToday,
        isFuture,
      });
    }

    weeks.push({ monthLabel, days });
  }

  return weeks;
}

export function UsageCadenceCalendar({
  history,
  filter,
  accentColor,
  isSampleData,
}: {
  history: HistoryPoint[];
  filter: 'all' | ProviderId;
  accentColor: string;
  isSampleData: boolean;
}) {
  const weeks = useMemo(
    () => buildCalendarWeeks(history, filter, isSampleData, WEEKS),
    [history, filter, isSampleData]
  );
  const [hovered, setHovered] = useState<CalendarDayCell | null>(null);

  return (
    <div className="nb-module rounded-[20px] p-5 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <span className="nb-label">{WEEKS}-Week Usage Cadence</span>
          <span className="font-mono text-[11px] font-semibold nb-ink-muted tabular-nums">
            {hovered
              ? `${hovered.weekday}, ${hovered.label} · ${
                  hovered.isFuture ? 'Upcoming' : LEVEL_TEXT[hovered.level]
                }`
              : 'Hover any day for date'}
          </span>
        </div>

        <div className="flex items-center gap-1.5 text-[10.5px] font-mono nb-ink-subtle shrink-0">
          <span>LIGHT</span>
          {[0, 1, 2, 3].map((lvl) => (
            <span
              key={lvl}
              className="w-2.5 h-2.5 rounded-full"
              style={{
                background: lvl === 0 ? 'var(--nb-ring-track)' : accentColor,
                opacity: lvl === 0 ? 1 : lvl === 1 ? 0.35 : lvl === 2 ? 0.68 : 1,
              }}
            />
          ))}
          <span>HEAVY</span>
        </div>
      </div>

      <div className="nb-well rounded-[14px] p-4 overflow-x-auto">
        <div className="min-w-[440px]">
          {/* Month Headers Row */}
          <div className="grid grid-cols-[36px_repeat(5,minmax(0,1fr))] gap-2 mb-2">
            <span />
            {weeks.map((week, wIdx) => (
              <span
                key={wIdx}
                className="font-mono text-[10.5px] font-bold uppercase nb-ink-subtle text-center whitespace-nowrap"
              >
                {week.monthLabel ?? ''}
              </span>
            ))}
          </div>

          {/* 7 Weekday Rows (Mon - Sun) */}
          <div className="space-y-2">
            {DAY_LABELS.map((dayName, dayIdx) => (
              <div
                key={dayName}
                className="grid grid-cols-[36px_repeat(5,minmax(0,1fr))] gap-2 items-center"
              >
                <span className="font-mono text-[10.5px] font-bold nb-ink-subtle">
                  {dayName}
                </span>

                {weeks.map((week, wIdx) => {
                  const cell = week.days[dayIdx];
                  return (
                    <button
                      key={`${wIdx}-${dayIdx}`}
                      type="button"
                      onMouseEnter={() => setHovered(cell)}
                      onMouseLeave={() => setHovered(null)}
                      onFocus={() => setHovered(cell)}
                      title={`${cell.weekday}, ${cell.label} — ${
                        cell.isFuture ? 'Upcoming' : LEVEL_TEXT[cell.level]
                      }`}
                      className="mx-auto w-4 h-4 rounded-full transition-transform hover:scale-125 cursor-pointer"
                      style={{
                        background:
                          cell.isFuture || cell.level === 0
                            ? 'var(--nb-ring-track)'
                            : accentColor,
                        opacity: cell.isFuture
                          ? 0.22
                          : cell.level === 0
                            ? 0.85
                            : cell.level === 1
                              ? 0.38
                              : cell.level === 2
                                ? 0.7
                                : 1,
                        boxShadow:
                          !cell.isFuture && cell.level === 3
                            ? `0 0 8px ${accentColor}`
                            : 'inset 0 1px 2px rgba(0,0,0,0.35)',
                        outline: cell.isToday ? '2px solid var(--nb-ink)' : 'none',
                        outlineOffset: '2px',
                      }}
                    />
                  );
                })}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
