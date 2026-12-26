import React, { useState, Suspense, lazy } from 'react';
import { Calendar, Share, Sun } from 'reicon-react';
import { v4 as uuidv4 } from 'uuid';
import TodayList from '../components/TodayList';
import { ArchiveSemesterModal } from '../components/settings/ArchiveSemesterModal';
import { AppModal } from '../components/AppModal';
import { useSubjects } from '../store/useSubjects';
import { useAttendance } from '../store/useAttendance';
import { useSettings } from '../store/useSettings';
import { registerBackHandler } from '../lib/backHandler';
import { useCurrentDate } from '../lib/useCurrentDate';
import { isSemesterEnded } from '../lib/dateUtils';

const ShareModal = lazy(() => import('../components/ShareModal'));

const Today: React.FC = () => {
  const { subjects } = useSubjects();
  const { records } = useAttendance();
  const { settings, addHoliday, deleteHoliday, archiveSemester } = useSettings();
  const [showShareModal, setShowShareModal] = useState(false);
  const [showArchiveModal, setShowArchiveModal] = useState(false);
  const [infoModal, setInfoModal] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    type?: 'error' | 'alert' | 'success';
  } | null>(null);

  // Hardware Back Button listener
  React.useEffect(() => {
    if (!showShareModal && !showArchiveModal && !infoModal) return;

    const unregister = registerBackHandler(() => {
      if (infoModal) {
        setInfoModal(null);
        return true;
      }
      if (showArchiveModal) {
        setShowArchiveModal(false);
        return true;
      }
      if (showShareModal) {
        setShowShareModal(false);
        return true;
      }
      return false;
    });

    return unregister;
  }, [showShareModal, showArchiveModal, infoModal]);

  const { todayStr: todayDateStr } = useCurrentDate();
  const semesterEnded = isSemesterEnded(settings.semesterEndDate, todayDateStr);
  const todayHoliday = settings.holidays?.find(h => todayDateStr >= h.startDate && todayDateStr <= h.endDate);

  return (
    <div className="min-h-screen bg-transparent text-slate-800 dark:text-slate-100 p-5 pb-28">
      <header className="mb-6 flex justify-between items-center">
        <div>
          <h1 className="text-3xl font-black text-slate-900 dark:text-white uppercase tracking-tight">Today</h1>
          <p className="text-xs font-bold text-slate-500 dark:text-slate-400 tracking-wider uppercase">
            {semesterEnded ? 'Semester completed' : 'Mark your attendance'}
          </p>
        </div>
        <button 
          onClick={() => setShowShareModal(true)}
          aria-label="Share attendance summary"
          className="neu-btn w-10 h-10 rounded-2xl flex items-center justify-center text-blue-500 hover:scale-105"
        >
          <Share size={20} weight="Outline" />
        </button>
      </header>

      {!semesterEnded && (
        todayHoliday ? (
          <div className="mb-6 neu-card rounded-3xl p-4.5 border-amber-500/30 flex justify-between items-center">
            <div className="flex items-center gap-3.5">
              <div className="neu-flat-sm w-11 h-11 rounded-2xl flex items-center justify-center text-amber-500">
                <Sun size={20} weight="Outline" />
              </div>
              <div>
                <p className="text-amber-600 dark:text-amber-400 font-extrabold text-sm">Today is a Holiday</p>
                <p className="text-amber-600/80 dark:text-amber-400/80 text-xs font-medium">{todayHoliday.name || 'Academic Holiday'} • No classes scheduled</p>
              </div>
            </div>
            <button 
              onClick={() => deleteHoliday(todayHoliday.id)}
              className="neu-btn text-xs font-bold text-amber-600 dark:text-amber-400 px-3.5 py-1.5 rounded-xl cursor-pointer"
            >
              Remove
            </button>
          </div>
        ) : (
          <button
            onClick={() => addHoliday({ id: uuidv4(), name: 'Holiday', startDate: todayDateStr, endDate: todayDateStr })}
            className="mb-6 w-full neu-card rounded-3xl p-4 flex items-center justify-center gap-2 text-blue-600 dark:text-blue-400 cursor-pointer active:scale-[0.99] transition-all"
          >
            <Calendar size={20} weight="Outline" />
            <span className="font-extrabold text-sm">Mark Today as Holiday</span>
          </button>
        )
      )}

      <section>
        <h2 className="text-xs font-black text-slate-500 dark:text-slate-400 uppercase tracking-widest mb-4">
          {semesterEnded ? 'End of Semester' : 'Daily Schedule'}
        </h2>
        <TodayList onStartNewSemester={() => setShowArchiveModal(true)} />
      </section>
      
      {!semesterEnded && (
        <div className="mt-8 neu-card rounded-3xl p-4.5">
          <p className="text-blue-500 dark:text-blue-400 text-xs font-black mb-1 uppercase tracking-wider">Attendance Tip</p>
          <p className="text-slate-500 dark:text-slate-400 text-[11px] leading-relaxed font-medium max-w-[65ch]">
            Marking attendance here updates your "Bunk Budget" in real-time. 
            Use 'Cancel' for cancelled classes to exclude them from calculations.
          </p>
        </div>
      )}

      {/* Interactive Share Modal */}
      {showShareModal && (
        <Suspense fallback={null}>
          <ShareModal
            isOpen={showShareModal}
            onClose={() => setShowShareModal(false)}
            subjects={subjects}
            records={records}
          />
        </Suspense>
      )}

      <ArchiveSemesterModal
        isOpen={showArchiveModal}
        subjects={subjects}
        records={records}
        settings={settings}
        onArchive={archiveSemester}
        onClose={() => setShowArchiveModal(false)}
        onError={(title, message) => setInfoModal({ isOpen: true, title, message, type: 'error' })}
      />

      {infoModal && (
        <AppModal
          isOpen={infoModal.isOpen}
          title={infoModal.title}
          message={infoModal.message}
          type={infoModal.type}
          confirmText="OK"
          onConfirm={() => setInfoModal(null)}
        />
      )}
    </div>
  );
};

export default Today;
