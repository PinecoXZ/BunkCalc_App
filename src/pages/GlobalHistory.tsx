import React, { useState, useMemo, useEffect } from 'react';
import { useAttendance } from '../store/useAttendance';
import { useSubjects } from '../store/useSubjects';
import { parseLocalDate } from '../lib/calculations';
import EmptyState from '../components/EmptyState';
import { AppModal } from '../components/AppModal';
import { registerBackHandler } from '../lib/backHandler';

interface Props {
  onBack: () => void;
  onOpenToday?: () => void;
}

const GlobalHistory: React.FC<Props> = ({ onBack, onOpenToday }) => {
  const { records, unmarkAttendance, markAttendance } = useAttendance();
  const { subjects } = useSubjects();

  const [filterSubjectId, setFilterSubjectId] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [showDateFilter, setShowDateFilter] = useState(false);
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');

  const [modal, setModal] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    type?: 'error' | 'alert' | 'success' | 'confirm';
    confirmText?: string;
    cancelText?: string;
    onConfirm: () => void;
  } | null>(null);

  const [displayLimit, setDisplayLimit] = useState<number>(50);

  useEffect(() => {
    if (!modal) return;
    return registerBackHandler(() => {
      setModal(null);
      return true;
    });
  }, [modal]);

  const sortedRecords = useMemo(() => {
    return [...records]
      .filter(record => {
        if (filterSubjectId !== 'all' && record.subjectId !== filterSubjectId) return false;
        if (filterStatus !== 'all' && record.status !== filterStatus) return false;
        if (startDate && record.date < startDate) return false;
        if (endDate && record.date > endDate) return false;
        return true;
      })
      .sort((a, b) => {
        const dateDiff = b.date.localeCompare(a.date);
        if (dateDiff !== 0) return dateDiff;
        return (b.slot || '').localeCompare(a.slot || '');
      });
  }, [records, filterSubjectId, filterStatus, startDate, endDate]);

  const visibleRecords = useMemo(() => {
    return sortedRecords.slice(0, displayLimit);
  }, [sortedRecords, displayLimit]);

  const subjectNameMap = useMemo(() => new Map(subjects.map(s => [s.id, s.name])), [subjects]);

  const getSubjectName = (id: string) => {
    return subjectNameMap.get(id) || 'Deleted Subject';
  };

  return (
    <div className="min-h-screen bg-[var(--neu-bg)] text-slate-900 dark:text-white p-6 pb-28">
      <header className="mb-6 flex items-center gap-3.5">
        <button onClick={onBack} className="neu-btn p-2.5 rounded-2xl text-slate-700 dark:text-slate-200" aria-label="Back">
          <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7" />
          </svg>
        </button>
        <h1 className="text-2xl font-black tracking-tight">Attendance Log</h1>
      </header>

      {/* Filter Section */}
      <div className="neu-card rounded-3xl p-5 mb-6 space-y-3">
        <div className="flex gap-3">
          <div className="flex-1 min-w-0">
            <label htmlFor="history-filter-subject" className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 tracking-wider mb-1 truncate">Subject</label>
            <select
              id="history-filter-subject"
              value={filterSubjectId}
              onChange={(e) => {
                setFilterSubjectId(e.target.value);
                setDisplayLimit(50);
              }}
              className="w-full neu-input rounded-xl px-3 py-2 text-xs font-bold outline-none text-slate-900 dark:text-white cursor-pointer"
            >
              <option value="all" className="bg-slate-50 dark:bg-slate-900">All Subjects</option>
              {subjects.map(s => (
                <option key={s.id} value={s.id} className="bg-slate-50 dark:bg-slate-900">{s.name}</option>
              ))}
            </select>
          </div>
          <div className="w-1/3 min-w-[100px]">
            <label htmlFor="history-filter-status" className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 tracking-wider mb-1">Status</label>
            <select
              id="history-filter-status"
              value={filterStatus}
              onChange={(e) => {
                setFilterStatus(e.target.value);
                setDisplayLimit(50);
              }}
              className="w-full neu-input rounded-xl px-3 py-2 text-xs font-bold outline-none text-slate-900 dark:text-white cursor-pointer"
            >
              <option value="all" className="bg-slate-50 dark:bg-slate-900">All</option>
              <option value="present" className="bg-slate-50 dark:bg-slate-900">Present</option>
              <option value="absent" className="bg-slate-50 dark:bg-slate-900">Absent</option>
              <option value="cancelled" className="bg-slate-50 dark:bg-slate-900">Cancelled</option>
            </select>
          </div>
        </div>

        <button 
          type="button"
          onClick={() => setShowDateFilter(!showDateFilter)}
          className="flex items-center gap-1.5 text-[10px] font-black uppercase text-blue-600 dark:text-blue-400 tracking-wider hover:underline"
        >
          {showDateFilter ? 'Hide Date Filter' : 'Filter by Date'}
          <svg className={`w-3.5 h-3.5 transition-transform ${showDateFilter ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
          </svg>
        </button>

        {showDateFilter && (
          <div className="flex gap-3 pt-2 border-t border-slate-200/60 dark:border-slate-800/80">
            <div className="flex-1">
              <label htmlFor="history-filter-start" className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 tracking-wider mb-1">Start Date</label>
              <input 
                id="history-filter-start"
                type="date" 
                value={startDate}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setDisplayLimit(50);
                }}
                className="w-full neu-input rounded-xl px-3 py-2 text-xs font-bold outline-none text-slate-900 dark:text-white"
              />
            </div>
            <div className="flex-1">
              <label htmlFor="history-filter-end" className="block text-[10px] font-bold uppercase text-slate-500 dark:text-slate-400 tracking-wider mb-1">End Date</label>
              <input 
                id="history-filter-end"
                type="date" 
                value={endDate}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setDisplayLimit(50);
                }}
                className="w-full neu-input rounded-xl px-3 py-2 text-xs font-bold outline-none text-slate-900 dark:text-white"
              />
            </div>
          </div>
        )}
        
        <p className="text-[10px] font-bold uppercase text-slate-400 dark:text-slate-500 text-center tracking-wider pt-1">
          Showing {sortedRecords.length} of {records.length} records
        </p>
      </div>

      <div className="space-y-3">
        {records.length === 0 ? (
          <EmptyState 
            icon="history"
            title="No Records Yet"
            subtitle="Your attendance log is empty. Start marking classes on the Today tab and your full history will appear here."
            tip="Tip: Forgot to mark an earlier day? Use the Calendar view on Dashboard to backfill past classes."
            action={onOpenToday ? { label: 'Go to Today', onClick: onOpenToday } : undefined}
          />
        ) : visibleRecords.length === 0 ? (
          <div className="neu-card rounded-3xl p-8 text-center space-y-3">
            <p className="text-base font-black text-slate-900 dark:text-white">No Matching Records</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No attendance records match your active filters.
            </p>
            <button
              type="button"
              onClick={() => {
                setFilterSubjectId('all');
                setFilterStatus('all');
                setStartDate('');
                setEndDate('');
                setDisplayLimit(50);
              }}
              className="neu-btn px-4 py-2 rounded-xl text-xs font-black uppercase tracking-wider text-blue-600 dark:text-blue-400"
            >
              Reset Filters
            </button>
          </div>
        ) : (
          <>
            {visibleRecords.map((record) => (
              <div key={record.id} className="neu-flat-sm rounded-2xl p-4 flex justify-between items-center">
                <div className="flex-1">
                  <p className="text-[10px] font-black uppercase text-blue-600 dark:text-blue-400 tracking-wider mb-0.5">
                    {parseLocalDate(record.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', weekday: 'short' })}
                    {record.slot ? ` • ${record.slot}` : ''}
                  </p>
                  <h3 className="font-bold text-sm truncate text-slate-900 dark:text-white">{getSubjectName(record.subjectId)}</h3>
                  {record.status !== 'cancelled' ? (
                    <button 
                      onClick={() => markAttendance({ ...record, status: record.status === 'present' ? 'absent' : 'present' })}
                      className={`neu-inset inline-flex items-center gap-1 text-[10px] font-black uppercase mt-1 px-2.5 py-1 rounded-xl active:scale-95 transition-transform ${
                        record.status === 'present' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {record.status}
                      <svg xmlns="http://www.w3.org/2000/svg" className="h-3 w-3 opacity-60" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
                      </svg>
                    </button>
                  ) : (
                    <p className="text-[10px] font-black uppercase mt-1 text-slate-500">
                      {record.status}
                    </p>
                  )}
                </div>
                <button 
                  onClick={() => setModal({
                    isOpen: true,
                    title: "Delete Record",
                    message: `Delete this ${record.status} record for ${getSubjectName(record.subjectId)} on ${parseLocalDate(record.date).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', weekday: 'short' })}?`,
                    type: "confirm",
                    confirmText: "Delete",
                    cancelText: "Cancel",
                    onConfirm: () => {
                      unmarkAttendance(record.id);
                      setModal(null);
                    }
                  })}
                  className="neu-btn text-slate-400 hover:text-rose-500 p-2 rounded-xl"
                  aria-label="Delete Record"
                >
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4.5 w-4.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                  </svg>
                </button>
              </div>
            ))}
            {sortedRecords.length > displayLimit && (
              <button
                onClick={() => setDisplayLimit(prev => prev + 50)}
                className="w-full mt-4 neu-btn py-3.5 rounded-2xl font-black text-xs uppercase tracking-wider text-blue-600 dark:text-blue-400"
              >
                Load More Records ({sortedRecords.length - displayLimit} remaining)
              </button>
            )}
          </>
        )}
      </div>

      {modal && (
        <AppModal
          isOpen={modal.isOpen}
          title={modal.title}
          message={modal.message}
          type={modal.type}
          confirmText={modal.confirmText}
          cancelText={modal.cancelText}
          onConfirm={modal.onConfirm}
          onCancel={() => setModal(null)}
        />
      )}
    </div>
  );
};

export default GlobalHistory;
