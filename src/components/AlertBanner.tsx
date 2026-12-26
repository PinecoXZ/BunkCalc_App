import React, { useMemo } from 'react';
import type { Subject } from '../lib/types';
import { useAttendance } from '../store/useAttendance';
import { useSettings } from '../store/useSettings';
import { calculateSubjectStats } from '../lib/calculations';
import { isSemesterEnded } from '../lib/dateUtils';
import { useCurrentDate } from '../lib/useCurrentDate';

interface Props {
  subjects: Subject[];
  onPress?: () => void;
}

const AlertBanner: React.FC<Props> = ({ subjects, onPress }) => {
  const { records } = useAttendance();
  const { settings } = useSettings();
  const { todayStr } = useCurrentDate();
  const semesterEnded = isSemesterEnded(settings.semesterEndDate, todayStr);

  const { dangerSubjects, warningSubjects } = useMemo(() => {
    if (semesterEnded) return { dangerSubjects: [], warningSubjects: [] };
    const danger: Subject[] = [];
    const warning: Subject[] = [];

    for (const s of subjects) {
      const stats = calculateSubjectStats(
        s,
        records,
        settings.semesterEndDate,
        settings.holidays,
        settings.globalThreshold
      );
      const subjectThreshold = s.threshold ?? settings.globalThreshold;
      const isDanger = stats.bunkBudget < 0 || stats.attendancePct < subjectThreshold * 100;
      const isWarning =
        !isDanger &&
        (stats.bunkBudget <= 3 || stats.attendancePct < (subjectThreshold + settings.warningBuffer) * 100);

      if (isDanger) danger.push(s);
      else if (isWarning) warning.push(s);
    }

    return { dangerSubjects: danger, warningSubjects: warning };
  }, [
    subjects,
    records,
    settings.semesterEndDate,
    settings.holidays,
    settings.globalThreshold,
    settings.warningBuffer,
    semesterEnded,
  ]);

  const totalFlagged = dangerSubjects.length + warningSubjects.length;
  if (semesterEnded || totalFlagged === 0) return null;

  const hasDanger = dangerSubjects.length > 0;
  const title = hasDanger ? 'Danger Zone' : 'Warning Zone';
  const subtitle = hasDanger
    ? dangerSubjects.length === 1
      ? `${dangerSubjects[0].name} is below safe threshold.${warningSubjects.length > 0 ? ` (+${warningSubjects.length} warning)` : ''}`
      : `${dangerSubjects.length} subjects below target.${warningSubjects.length > 0 ? ` ${warningSubjects.length} in warning buffer.` : ''}`
    : warningSubjects.length === 1
      ? `${warningSubjects[0].name} is close to minimum threshold.`
      : `${warningSubjects.length} subjects are close to minimum threshold.`;

  const content = (
    <>
      <div
        className={`absolute -left-4 top-1/2 -translate-y-1/2 w-20 h-20 rounded-full blur-2xl anim-pulse-glow ${
          hasDanger ? 'bg-rose-500/15' : 'bg-amber-500/15'
        }`}
      />
      <div
        className={`neu-flat-sm p-2.5 rounded-xl shrink-0 relative z-10 ${
          hasDanger ? 'bg-rose-500/20 text-rose-500' : 'bg-amber-500/20 text-amber-500'
        }`}
      >
        <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor">
          <path
            fillRule="evenodd"
            d="M8.257 3.099c.765-1.36 2.722-1.36 3.486 0l5.58 9.92c.75 1.334-.213 2.98-1.742 2.98H4.42c-1.53 0-2.493-1.646-1.743-2.98l5.58-9.92zM11 13a1 1 0 11-2 0 1 1 0 012 0zm-1-8a1 1 0 00-1 1v3a1 1 0 002 0V6a1 1 0 00-1-1z"
            clipRule="evenodd"
          />
        </svg>
      </div>
      <div className="relative z-10 flex-1 min-w-0 text-left">
        <h4 className={`font-black text-sm ${hasDanger ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400'}`}>
          {title}
        </h4>
        <p className={`text-xs font-medium ${hasDanger ? 'text-rose-600/80 dark:text-rose-300/80' : 'text-amber-700/80 dark:text-amber-300/80'}`}>
          {subtitle}
        </p>
      </div>
      {onPress && (
        <span
          className={`relative z-10 text-[10px] font-black uppercase tracking-wider shrink-0 ${
            hasDanger ? 'text-rose-500' : 'text-amber-500'
          }`}
        >
          View →
        </span>
      )}
    </>
  );

  const sharedClasses = `relative w-full neu-card rounded-2xl p-3.5 mb-3.5 flex items-center gap-3 overflow-hidden anim-slide-up border ${
    hasDanger
      ? 'border-rose-500/30 bg-gradient-to-r from-rose-500/10 via-rose-500/5 to-transparent'
      : 'border-amber-500/30 bg-gradient-to-r from-amber-500/10 via-amber-500/5 to-transparent'
  }`;

  if (onPress) {
    return (
      <button
        type="button"
        onClick={onPress}
        className={`${sharedClasses} cursor-pointer active:scale-[0.98] transition-transform`}
      >
        {content}
      </button>
    );
  }

  return <div className={sharedClasses}>{content}</div>;
};

export default AlertBanner;
