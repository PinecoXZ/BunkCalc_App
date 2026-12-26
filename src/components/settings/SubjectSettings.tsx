import React from 'react';
import { DocumentUpload, Qr, Trash } from 'reicon-react';
import type { Subject } from '../../lib/types';
import SubHeader from './SubHeader';

interface SubjectSettingsProps {
  subjects: Subject[];
  onDeleteSubject: (id: string, name: string) => void;
  onOpenTimetableImport?: () => void;
  onOpenShareSection?: () => void;
  onBack: () => void;
}

export const SubjectSettings: React.FC<SubjectSettingsProps> = ({
  subjects,
  onDeleteSubject,
  onOpenTimetableImport,
  onOpenShareSection,
  onBack,
}) => {
  return (
    <div className="animate-in fade-in duration-150 space-y-6">
      <SubHeader
        title="Manage Subjects"
        subtitle={`${subjects.length} course(s) currently enrolled`}
        onBack={onBack}
      />

      {onOpenTimetableImport && (
        <button
          type="button"
          onClick={onOpenTimetableImport}
          className="w-full neu-card rounded-3xl p-4.5 flex items-center justify-between gap-3 text-left border border-blue-500/20 active:scale-[0.98] transition-transform cursor-pointer"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl neu-inset flex items-center justify-center text-blue-500 shrink-0">
              <DocumentUpload size={20} weight="Outline" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-black text-slate-900 dark:text-white truncate">
                Import Timetable (Photo / PDF)
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                Auto-capture subjects &amp; weekly schedule slots
              </p>
            </div>
          </div>
          <span className="neu-btn px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider text-blue-600 dark:text-blue-400 shrink-0">
            Upload
          </span>
        </button>
      )}

      {onOpenShareSection && subjects.length > 0 && (
        <button
          type="button"
          onClick={onOpenShareSection}
          className="w-full neu-card rounded-3xl p-4.5 flex items-center justify-between gap-3 text-left border border-purple-500/20 active:scale-[0.98] transition-transform cursor-pointer"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl neu-inset flex items-center justify-center text-purple-500 shrink-0">
              <Qr size={20} weight="Outline" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-black text-slate-900 dark:text-white truncate">
                Share Section Timetable
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                QR code, link &amp; .bunkcalc file for classmates
              </p>
            </div>
          </div>
          <span className="neu-btn px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider text-purple-600 dark:text-purple-400 shrink-0">
            Share QR
          </span>
        </button>
      )}

      <div className="space-y-3">
        {subjects.length === 0 ? (
          <div className="text-center py-8 px-4 space-y-1.5">
            <p className="text-xs font-bold text-slate-700 dark:text-slate-300">No enrolled subjects yet</p>
            <p className="text-[11px] text-slate-400 max-w-[44ch] mx-auto leading-relaxed">
              Tap Import Timetable above to scan a PDF/photo or QR code, or add subjects manually from the Dashboard.
            </p>
          </div>
        ) : (
          subjects.map((subject) => (
            <div key={subject.id} className="neu-flat-sm rounded-3xl p-4.5 flex justify-between items-center">
              <div>
                <p className="font-bold text-slate-900 dark:text-white">{subject.name}</p>
                <div className="flex items-center gap-2 mt-1 flex-wrap">
                  <span className="text-xs text-slate-500 dark:text-slate-400 font-medium">
                    {subject.credits} Credits • {subject.schedule.length} classes/week
                  </span>
                  {subject.room && (
                    <span className="text-[10px] font-bold neu-inset text-slate-600 dark:text-slate-300 px-2 py-0.5 rounded-lg">
                      {subject.room}
                    </span>
                  )}
                  {subject.faculty && (
                    <span className="text-[10px] font-medium text-slate-400 truncate max-w-[120px]">
                      {subject.faculty}
                    </span>
                  )}
                </div>
              </div>
              <button 
                onClick={() => onDeleteSubject(subject.id, subject.name)}
                className="neu-btn text-rose-500 p-2.5 rounded-xl"
                aria-label={`Delete ${subject.name}`}
              >
                <Trash size={20} weight="Outline" />
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
};

export default SubjectSettings;

