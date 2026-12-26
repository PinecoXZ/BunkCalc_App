import React, { useEffect, useState, useMemo } from 'react';
import type { AttendanceRecord, Subject } from '../lib/types';
import { parseLocalDate } from '../lib/calculations';

interface Props {
  records: AttendanceRecord[];
  subjects?: Subject[];
  threshold: number;
}

const formatShortDate = (d: Date) =>
  d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

const WeeklyChart: React.FC<Props> = ({ records, subjects = [], threshold }) => {
  const [mounted, setMounted] = useState(false);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setMounted(true), 10);
    return () => clearTimeout(timer);
  }, []);

  const weekData = useMemo(() => {
    const labSubjectIds = new Set(subjects.filter((s) => s.isLab).map((s) => s.id));
    const today = new Date();
    const currentDay = today.getDay(); // 0 is Sunday, 1 is Monday
    const diffToMonday = currentDay === 0 ? 6 : currentDay - 1;

    const currentMonday = new Date(today);
    currentMonday.setDate(today.getDate() - diffToMonday);
    currentMonday.setHours(0, 0, 0, 0);

    interface WeekBucket {
      start: Date;
      end: Date;
      label: string;
      present: number;
      absent: number;
    }

    const weeks: WeekBucket[] = [];
    for (let i = 7; i >= 0; i--) {
      const weekStart = new Date(currentMonday);
      weekStart.setDate(currentMonday.getDate() - i * 7);

      const weekEnd = new Date(weekStart);
      weekEnd.setDate(weekStart.getDate() + 6);
      weekEnd.setHours(23, 59, 59, 999);

      const d = new Date(Date.UTC(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate()));
      const dayNum = d.getUTCDay() || 7;
      d.setUTCDate(d.getUTCDate() + 4 - dayNum);
      const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
      const weekNo = Math.ceil((((d.getTime() - yearStart.getTime()) / 86400000) + 1) / 7);

      weeks.push({
        start: weekStart,
        end: weekEnd,
        label: `W${weekNo}`,
        present: 0,
        absent: 0,
      });
    }

    records.forEach((r) => {
      if (r.status === 'cancelled') return;
      const d = parseLocalDate(r.date);
      const weight = labSubjectIds.has(r.subjectId) ? 2 : 1;
      for (const w of weeks) {
        if (d >= w.start && d <= w.end) {
          if (r.status === 'present') w.present += weight;
          else if (r.status === 'absent') w.absent += weight;
          break;
        }
      }
    });

    return weeks.map((w) => {
      const total = w.present + w.absent;
      const percentage = total === 0 ? 0 : (w.present / total) * 100;
      return { ...w, total, percentage };
    });
  }, [records, subjects]);

  const activeWeek = selectedIdx !== null ? weekData[selectedIdx] : null;

  const getBarGradient = (percentage: number, total: number) => {
    if (total === 0) return 'bg-transparent';
    if (percentage >= threshold * 100) return 'bg-gradient-to-t from-emerald-600 to-emerald-400';
    if (percentage >= threshold * 100 - 5) return 'bg-gradient-to-t from-amber-600 to-amber-400';
    return 'bg-gradient-to-t from-rose-600 to-rose-400';
  };

  return (
    <section className="mb-8">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-xs font-black text-slate-500 dark:text-slate-400 uppercase tracking-widest">
          Weekly Trend
        </h2>
        <span className="text-[10px] font-bold text-slate-400 dark:text-slate-500">
          Tap a week for details
        </span>
      </div>
      <div className="neu-card rounded-3xl p-5">
        <div className="h-44 flex items-end justify-between gap-2 pt-5 pb-2">
          {weekData.map((week, idx) => {
            const height = week.total === 0 ? 0 : Math.max(10, week.percentage);
            const isSelected = selectedIdx === idx;
            return (
              <button
                key={idx}
                type="button"
                aria-pressed={isSelected}
                aria-label={
                  week.total === 0
                    ? `${week.label}: no classes logged`
                    : `${week.label}: ${Math.round(week.percentage)}% (${week.present} of ${week.total} sessions)`
                }
                onClick={() => setSelectedIdx((prev) => (prev === idx ? null : idx))}
                className="flex flex-col items-center flex-1 h-full justify-end cursor-pointer rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 active:scale-[0.97] transition-transform"
              >
                <div className="w-full flex justify-center relative h-full items-end">
                  <span
                    className={`absolute -top-5 text-[10px] font-black tabular-nums transition-opacity ${
                      week.total === 0
                        ? 'text-slate-400/60 dark:text-slate-600'
                        : isSelected
                          ? 'text-blue-600 dark:text-blue-400 opacity-100'
                          : 'text-slate-500 dark:text-slate-400 opacity-85'
                    }`}
                  >
                    {week.total === 0 ? '–' : `${Math.round(week.percentage)}%`}
                  </span>
                  {/* Recessed vertical trough */}
                  <div
                    className={`neu-inset w-full max-w-[24px] h-full rounded-2xl p-1 flex items-end justify-center overflow-hidden transition-shadow ${
                      isSelected ? 'ring-2 ring-blue-500/60' : ''
                    }`}
                  >
                    <div
                      className={`w-full rounded-xl transition-all duration-700 ease-out shadow-sm ${getBarGradient(week.percentage, week.total)}`}
                      style={{ height: mounted ? `${height}%` : '0%' }}
                    />
                  </div>
                </div>
                <span
                  className={`text-[10px] font-bold mt-2 ${
                    isSelected ? 'text-blue-600 dark:text-blue-400' : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {week.label}
                </span>
              </button>
            );
          })}
        </div>

        {activeWeek && (
          <div className="mt-3 pt-3 border-t border-slate-200/60 dark:border-slate-800/60 flex items-center justify-between text-xs gap-2 animate-in fade-in duration-150">
            <div className="min-w-0">
              <p className="font-black text-slate-900 dark:text-white">
                {activeWeek.label}{' '}
                <span className="font-medium text-slate-500 dark:text-slate-400">
                  ({formatShortDate(activeWeek.start)} – {formatShortDate(activeWeek.end)})
                </span>
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums mt-0.5">
                {activeWeek.total === 0
                  ? 'No classes logged this week (holiday or break).'
                  : `${activeWeek.present} present · ${activeWeek.absent} absent (${activeWeek.total} sessions, labs = 2)`}
              </p>
            </div>
            {activeWeek.total > 0 && (
              <span
                className={`neu-flat-sm px-2.5 py-1 rounded-xl text-xs font-black tabular-nums shrink-0 ${
                  activeWeek.percentage >= threshold * 100
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : activeWeek.percentage >= threshold * 100 - 5
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-rose-600 dark:text-rose-400'
                }`}
              >
                {activeWeek.percentage.toFixed(0)}%
              </span>
            )}
          </div>
        )}
      </div>
    </section>
  );
};

export default WeeklyChart;
