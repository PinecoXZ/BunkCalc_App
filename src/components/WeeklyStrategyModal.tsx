import React, { useEffect, useMemo } from 'react';
import { useSubjects } from '../store/useSubjects';
import { useAttendance } from '../store/useAttendance';
import { useSettings } from '../store/useSettings';
import { calculateSubjectStats } from '../lib/calculations';
import { toISODateStr } from '../lib/dateUtils';
import { registerBackHandler } from '../lib/backHandler';

interface WeeklyStrategyModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const WeeklyStrategyModal: React.FC<WeeklyStrategyModalProps> = ({ isOpen, onClose }) => {
  const { subjects } = useSubjects();
  const { records } = useAttendance();
  const { settings } = useSettings();

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const unregisterBack = registerBackHandler(() => {
      onClose();
      return true;
    });
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      unregisterBack();
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  const { subjectStrategies, totalClassesThisWeek, atRiskCount, safeCount } = useMemo(() => {
    if (!isOpen) {
      return {
        subjectStrategies: [],
        totalClassesThisWeek: 0,
        atRiskCount: 0,
        safeCount: 0,
      };
    }

    // Build non-holiday day-of-week counts across the next 7 days
    const holidays = settings.holidays || [];
    const activeDayCounts = new Map<number, number>();
    const today = new Date();
    for (let offset = 0; offset < 7; offset++) {
      const d = new Date(today);
      d.setDate(today.getDate() + offset);
      const iso = toISODateStr(d);
      const isHoliday = holidays.some((h) => iso >= h.startDate && iso <= h.endDate);
      if (isHoliday) continue;
      const dow = d.getDay();
      activeDayCounts.set(dow, (activeDayCounts.get(dow) ?? 0) + 1);
    }

    const strategies = subjects.map((subject) => {
      const stats = calculateSubjectStats(
        subject,
        records,
        settings.semesterEndDate,
        settings.holidays,
        settings.globalThreshold
      );
      const multiplier = subject.isLab ? 2 : 1;
      const weeklySlotsCount = (subject.schedule || []).reduce(
        (sum, sc) => sum + (activeDayCounts.get(Number(sc.day)) ?? 0),
        0
      );
      const sessionsThisWeek = weeklySlotsCount * multiplier;

      const thresholdPct = (subject.threshold ?? settings.globalThreshold) * 100;
      const isCritical = stats.bunkBudget < 0;
      const isRisky = !isCritical && (stats.bunkBudget <= 2 || stats.attendancePct < thresholdPct);
      const isSafe = !isCritical && !isRisky;

      let advice: string;
      if (weeklySlotsCount === 0) {
        advice = 'No scheduled sessions in the next 7 days (holiday or break).';
      } else if (isCritical) {
        advice = subject.isLab
          ? `Must attend all ${weeklySlotsCount} lab session(s)! Need ${stats.classesNeededToRecover} consecutive lab(s) to recover above ${Math.round(thresholdPct)}%.`
          : `Must attend all ${sessionsThisWeek} classes! Need ${stats.classesNeededToRecover} consecutive classes to recover above ${Math.round(thresholdPct)}%.`;
      } else if (isRisky) {
        const unit = subject.isLab
          ? stats.bunkBudget === 1
            ? 'lab'
            : 'labs'
          : stats.bunkBudget === 1
            ? 'bunk'
            : 'bunks';
        advice = `Current attendance is ${stats.attendancePct.toFixed(1)}% with ${stats.bunkBudget} ${unit} remaining. Attend classes this week to build buffer.`;
      } else {
        const safeToBunkThisWeek = Math.min(
          stats.bunkBudget,
          subject.isLab ? weeklySlotsCount : sessionsThisWeek
        );
        const unit = subject.isLab
          ? safeToBunkThisWeek === 1
            ? 'lab'
            : 'labs'
          : safeToBunkThisWeek === 1
            ? 'class'
            : 'classes';
        advice = `You have a comfortable buffer. Can safely skip up to ${safeToBunkThisWeek} ${unit} if needed.`;
      }

      return {
        subject,
        stats,
        weeklySlotsCount,
        sessionsThisWeek,
        isCritical,
        isRisky,
        isSafe,
        advice,
      };
    });

    const totalClasses = strategies.reduce((sum, s) => sum + s.sessionsThisWeek, 0);
    const atRisk = strategies.filter((s) => s.isCritical || s.isRisky).length;
    const safe = strategies.filter((s) => s.isSafe).length;

    return {
      subjectStrategies: strategies,
      totalClassesThisWeek: totalClasses,
      atRiskCount: atRisk,
      safeCount: safe,
    };
  }, [isOpen, subjects, records, settings]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-sm animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-labelledby="weekly-strategy-title"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-[#161b24] border border-black/[0.08] dark:border-white/[0.1] shadow-2xl rounded-3xl w-full max-w-lg overflow-hidden flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="p-5 border-b border-slate-200/60 dark:border-slate-800/80 flex justify-between items-center">
          <div>
            <div className="flex items-center gap-2">
              <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5 text-blue-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
              </svg>
              <h2 id="weekly-strategy-title" className="text-lg font-black text-slate-900 dark:text-white tracking-tight">
                Weekly Bunk Strategy
              </h2>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 font-medium">
              Smart game-plan for next 7 days ({totalClassesThisWeek} active sessions)
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="neu-btn w-8 h-8 rounded-full flex items-center justify-center text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Overall summary banner */}
        <div className="p-4 bg-slate-500/5 flex gap-3 border-b border-slate-200/60 dark:border-slate-800/80">
          <div className="flex-1 p-3 rounded-2xl neu-inset text-center">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">Next 7 Days</span>
            <p className="text-xl font-black text-slate-900 dark:text-white mt-0.5 tabular-nums">{totalClassesThisWeek}</p>
          </div>
          <div className="flex-1 p-3 rounded-2xl neu-inset text-center">
            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-500">Safe Subjects</span>
            <p className="text-xl font-black text-emerald-600 dark:text-emerald-400 mt-0.5 tabular-nums">{safeCount}</p>
          </div>
          <div className="flex-1 p-3 rounded-2xl neu-inset text-center">
            <span className="text-[10px] font-bold uppercase tracking-wider text-rose-500">At Risk</span>
            <p className="text-xl font-black text-rose-600 dark:text-rose-400 mt-0.5 tabular-nums">{atRiskCount}</p>
          </div>
        </div>

        {/* Subject-wise breakdown */}
        <div className="p-5 overflow-y-auto flex-1 space-y-3.5">
          {subjectStrategies.map(({ subject, stats, weeklySlotsCount, sessionsThisWeek, isCritical, isRisky, advice }) => (
            <div key={subject.id} className="neu-flat-sm p-4 rounded-2xl space-y-2.5">
              <div className="flex justify-between items-start gap-2">
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <span
                      className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                        isCritical ? 'bg-rose-500' : isRisky ? 'bg-amber-500' : 'bg-emerald-500'
                      }`}
                    />
                    <span className="truncate">
                      {subject.name} {subject.isLab ? '(Lab)' : ''}
                    </span>
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                    {subject.isLab ? `${weeklySlotsCount} lab(s) (${sessionsThisWeek} hrs)` : `${sessionsThisWeek} classes`} next 7d &bull; Current: {stats.attendancePct.toFixed(1)}%
                  </p>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider shrink-0 ${
                    isCritical
                      ? 'bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/30'
                      : isRisky
                        ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400 border border-amber-500/30'
                        : 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30'
                  }`}
                >
                  {isCritical ? 'Must Attend' : isRisky ? 'Caution' : 'Safe'}
                </span>
              </div>

              <div className="neu-inset p-3 rounded-xl text-xs text-slate-700 dark:text-slate-300 font-medium leading-relaxed">
                {advice}
              </div>
            </div>
          ))}
        </div>

        {/* Footer */}
        <div className="p-4 border-t border-slate-200/60 dark:border-slate-800/80">
          <button
            type="button"
            onClick={onClose}
            className="neu-btn-primary w-full py-3.5 rounded-2xl text-xs font-black uppercase tracking-wider cursor-pointer"
          >
            Got It
          </button>
        </div>
      </div>
    </div>
  );
};
