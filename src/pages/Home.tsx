import React, { useState, useMemo, Suspense, lazy } from 'react';
import { DocumentUpload, Qr } from 'reicon-react';
import { useSubjects } from '../store/useSubjects';
import { useAttendance } from '../store/useAttendance';
import { useSettings } from '../store/useSettings';
import SubjectCard from '../components/SubjectCard';
import AlertBanner from '../components/AlertBanner';
import BunkMeter from '../components/BunkMeter';
import ThemedIcon from '../components/ThemedIcon';
import HelpTooltip from '../components/HelpTooltip';
import SkeletonLoader from '../components/SkeletonLoader';
import { calculateSubjectStats, calculateOverallStats, calculateAttendanceStreak } from '../lib/calculations';
import { executeTimetableImport } from '../lib/importActions';
import type { Subject } from '../lib/types';
import SemesterProgress from '../components/SemesterProgress';
import SemesterEndedSummaryCard from '../components/SemesterEndedSummaryCard';
import { WeeklyStrategyModal } from '../components/WeeklyStrategyModal';
import { ArchiveSemesterModal } from '../components/settings/ArchiveSemesterModal';
import { AppModal } from '../components/AppModal';
import { registerBackHandler } from '../lib/backHandler';
import { useCurrentDate } from '../lib/useCurrentDate';
import { isSemesterEnded } from '../lib/dateUtils';

// Lazy loaded heavy components
const TimetableGrid = lazy(() => import('../components/TimetableGrid'));
const SubjectModal = lazy(() => import('../components/SubjectModal'));
const TimetableImportModal = lazy(() => import('../components/TimetableImportModal'));
const ShareSectionModal = lazy(() => import('../components/ShareSectionModal'));

interface Props {
  onSelectSubject: (subject: Subject) => void;
  onOpenCalendar: () => void;
}

// Avoid re-running card fade-in stagger when returning to a scrolled Dashboard
let hasVisitedHomeOnce = false;

const Home: React.FC<Props> = ({ onSelectSubject, onOpenCalendar }) => {
  const [animateCardEntrance] = useState(() => !hasVisitedHomeOnce);
  React.useEffect(() => {
    hasVisitedHomeOnce = true;
  }, []);
  const {
    subjects,
    addSubject,
    updateSubject,
    deleteSubject,
    mergeImportedSubjects,
    replaceAllSubjectsWithReset,
  } = useSubjects();
  const records = useAttendance((state) => state.records);
  const settings = useSettings((state) => state.settings);
  const setSettings = useSettings((state) => state.setSettings);
  const archiveSemester = useSettings((state) => state.archiveSemester);
  const streak = useMemo(
    () => calculateAttendanceStreak(records, subjects, settings.holidays),
    [records, subjects, settings.holidays]
  );

  const [modalMode, setModalMode] = useState<'none' | 'add' | 'edit'>('none');
  const [editingSubject, setEditingSubject] = useState<Subject | null>(null);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [viewMode, setViewMode] = useState<'dashboard' | 'timetable'>('dashboard');
  const [showWeeklyStrategy, setShowWeeklyStrategy] = useState(false);
  const [showArchiveModal, setShowArchiveModal] = useState(false);
  const [infoModal, setInfoModal] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    type?: 'error' | 'alert' | 'success';
  } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [filterType, setFilterType] = useState<'all' | 'danger' | 'safe' | 'labs'>('all');
  const [sortBy, setSortBy] = useState<'risk' | 'attendance_asc' | 'attendance_desc' | 'name'>('risk');
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);
  const { now, todayStr } = useCurrentDate();
  const semesterEnded = isSemesterEnded(settings.semesterEndDate, todayStr);

  // Hardware Back Button listener for Home modals and view mode
  React.useEffect(() => {
    if (
      showImportModal ||
      (modalMode === 'none' &&
      !showWeeklyStrategy &&
      viewMode === 'dashboard' &&
      !deleteTarget &&
      !showArchiveModal &&
      !infoModal)
    ) {
      return;
    }

    const unregister = registerBackHandler(() => {
      if (infoModal) {
        setInfoModal(null);
        return true;
      }
      if (showArchiveModal) {
        setShowArchiveModal(false);
        return true;
      }
      if (deleteTarget) {
        setDeleteTarget(null);
        return true;
      }
      if (modalMode !== 'none') {
        setModalMode('none');
        setEditingSubject(null);
        return true;
      }
      if (showWeeklyStrategy) {
        setShowWeeklyStrategy(false);
        return true;
      }
      if (viewMode === 'timetable') {
        setViewMode('dashboard');
        return true;
      }
      return false;
    });

    return unregister;
  }, [showImportModal, modalMode, showWeeklyStrategy, viewMode, deleteTarget, showArchiveModal, infoModal]);

  // Compute Overall Bunk Budget & Overall Attendance using consolidated calculation engine
  const overallStats = React.useMemo(() => {
    return calculateOverallStats(
      subjects,
      records,
      settings.semesterEndDate,
      settings.holidays,
      settings.globalThreshold
    );
  }, [subjects, records, settings.semesterEndDate, settings.holidays, settings.globalThreshold]);

  const { liveClass, nextClass } = useMemo<{
    liveClass: { subject: Subject; time: string; endMins: number } | null;
    nextClass: { subject: Subject; time: string; startMins: number } | null;
  }>(() => {
    if (subjects.length === 0 || semesterEnded) return { liveClass: null, nextClass: null };

    const today = now.getDay();
    const currentMins = now.getHours() * 60 + now.getMinutes();

    const liveCandidates: { subject: Subject; time: string; startMins: number; endMins: number }[] = [];
    const upcoming: { subject: Subject; time: string; startMins: number }[] = [];

    subjects.forEach((s) => {
      s.schedule.forEach((slot) => {
        if (Number(slot.day) === today) {
          const [h, m] = slot.slot.split(':').map(Number);
          const startMins = h * 60 + m;
          const duration = s.isLab ? 120 : 60;
          const endMins = startMins + duration;

          if (currentMins >= startMins && currentMins < endMins) {
            liveCandidates.push({ subject: s, time: slot.slot, startMins, endMins });
          } else if (startMins > currentMins) {
            upcoming.push({ subject: s, time: slot.slot, startMins });
          }
        }
      });
    });

    liveCandidates.sort((a, b) => a.startMins - b.startMins || a.subject.name.localeCompare(b.subject.name));
    upcoming.sort((a, b) => a.startMins - b.startMins);

    const firstLive = liveCandidates[0];
    return {
      liveClass: firstLive ? { subject: firstLive.subject, time: firstLive.time, endMins: firstLive.endMins } : null,
      nextClass: upcoming[0] || null,
    };
  }, [subjects, now, semesterEnded]);

  // Precompute subject stats once upfront to prevent O(N log N) recalculations during filter & sort
  const subjectStatsMap = useMemo(() => {
    const map = new Map<string, ReturnType<typeof calculateSubjectStats>>();
    for (const s of subjects) {
      map.set(s.id, calculateSubjectStats(s, records, settings.semesterEndDate, settings.holidays, settings.globalThreshold));
    }
    return map;
  }, [subjects, records, settings.semesterEndDate, settings.holidays, settings.globalThreshold]);

  // Counts for filter chips derived from precomputed stats
  const filterCounts = useMemo(() => {
    let danger = 0;
    let safe = 0;
    let labs = 0;
    for (const s of subjects) {
      if (s.isLab) labs++;
      const stats = subjectStatsMap.get(s.id);
      if (stats) {
        const threshold = (s.threshold ?? settings.globalThreshold) * 100;
        if (stats.attendancePct < threshold || stats.bunkBudget < 0) {
          danger++;
        } else {
          safe++;
        }
      }
    }
    return { all: subjects.length, danger, safe, labs };
  }, [subjects, subjectStatsMap, settings.globalThreshold]);

  // Filter and Sort Subjects for fast student UX
  const filteredAndSortedSubjects = useMemo(() => {
    return subjects
      .filter((s) => {
        // Search query filter (name, code, room, faculty)
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          const matchName = s.name.toLowerCase().includes(q);
          const matchCode = s.code?.toLowerCase().includes(q);
          const matchRoom = s.room?.toLowerCase().includes(q);
          const matchFaculty = s.faculty?.toLowerCase().includes(q);
          if (!matchName && !matchCode && !matchRoom && !matchFaculty) return false;
        }

        const stats = subjectStatsMap.get(s.id)!;
        const threshold = (s.threshold ?? settings.globalThreshold) * 100;

        if (filterType === 'danger') {
          return stats.attendancePct < threshold || stats.bunkBudget < 0;
        }
        if (filterType === 'safe') {
          return stats.attendancePct >= threshold && stats.bunkBudget >= 0;
        }
        if (filterType === 'labs') {
          return s.isLab;
        }
        return true;
      })
      .sort((a, b) => {
        const statsA = subjectStatsMap.get(a.id)!;
        const statsB = subjectStatsMap.get(b.id)!;

        if (sortBy === 'risk') {
          // Lowest bunk budget first (urgent danger first)
          return statsA.bunkBudget - statsB.bunkBudget;
        }
        if (sortBy === 'attendance_asc') {
          return statsA.attendancePct - statsB.attendancePct;
        }
        if (sortBy === 'attendance_desc') {
          return statsB.attendancePct - statsA.attendancePct;
        }
        return a.name.localeCompare(b.name);
      });
  }, [subjects, subjectStatsMap, settings.globalThreshold, searchQuery, filterType, sortBy]);

  const handleSaveSubject = (subject: Subject) => {
    if (modalMode === 'add') {
      addSubject(subject);
    } else {
      updateSubject(subject);
    }
    setModalMode('none');
    setEditingSubject(null);
  };

  const handleDeleteSubject = (id: string, name: string) => {
    setDeleteTarget({ id, name });
  };

  const handleEditClick = (subject: Subject) => {
    setEditingSubject(subject);
    setModalMode('edit');
  };

  return (
    <div className="min-h-screen bg-transparent text-slate-800 dark:text-slate-100 p-4 pb-28">
      <header className="mb-5 flex justify-between items-center anim-fade-scale">
        <div>
          <h1 className="text-3xl font-black text-blue-500 italic uppercase tracking-tight">BunkCalc</h1>
          <div className="text-slate-500 dark:text-slate-400 text-xs font-black tracking-widest flex items-center gap-1">
            DASHBOARD
            <HelpTooltip
              title="Dashboard Overview"
              content="Track your overall attendance health, live class schedule, and safe bunk pool calculated for the semester."
            />
          </div>
        </div>
        <div className="flex gap-2.5 items-center">
          {streak >= 2 && (
            <div className="neu-flat-sm px-3 py-1.5 rounded-2xl flex items-center gap-1.5">
              <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 text-orange-500 animate-pulse" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 18.657A8 8 0 016.343 7.343S7 9 9 10c0-2 .5-5 2.986-7C14 5 16.09 5.777 17.656 7.343A7.975 7.975 0 0120 13a7.975 7.975 0 01-2.343 5.657z" />
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.879 16.121A3 3 0 1012.015 11L11 14H9c0 .768.293 1.536.879 2.121z" />
              </svg>
              <span className="text-orange-500 text-xs font-black">{streak}</span>
            </div>
          )}
          <button
            onClick={() => setShowImportModal(true)}
            className="neu-btn w-10 h-10 rounded-2xl flex items-center justify-center text-purple-500 active:scale-[0.98]"
            aria-label="Import Timetable"
            title="Import Timetable (Photo / PDF)"
          >
            <DocumentUpload size={20} weight="Outline" />
          </button>
          <button
            onClick={onOpenCalendar}
            className="neu-btn w-10 h-10 rounded-2xl flex items-center justify-center text-blue-500"
            aria-label="Open Calendar"
          >
            <ThemedIcon name="calendar" size={20} className="text-blue-500" />
          </button>
          <button
            onClick={() => setModalMode('add')}
            className="neu-btn w-10 h-10 rounded-2xl flex items-center justify-center text-emerald-500"
            aria-label="Add Subject"
          >
            <ThemedIcon name="plus" size={20} className="text-emerald-500" />
          </button>
        </div>
      </header>

      <AlertBanner
        subjects={subjects}
        onPress={() => {
          setViewMode('dashboard');
          setFilterType('danger');
          setSearchQuery('');
          requestAnimationFrame(() => {
            document.getElementById('your-subjects-section')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          });
        }}
      />

      {/* Weekly Strategy Quick Action Card */}
      {subjects.length > 0 && !semesterEnded && (
        <button
          type="button"
          onClick={() => setShowWeeklyStrategy(true)}
          className="w-full text-left mb-3.5 neu-card rounded-2xl p-3 flex items-center justify-between cursor-pointer hover:scale-[1.01] active:scale-[0.99] transition-all group"
        >
          <div className="flex items-center gap-3.5">
            <div className="neu-flat-sm w-11 h-11 rounded-2xl flex items-center justify-center text-blue-500">
              <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
              </svg>
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider">Weekly Bunk Strategy</span>
                <span className="neu-flat-sm bg-blue-600 text-white text-[9px] font-black px-2 py-0.5 rounded-full uppercase">Briefing</span>
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                Smart plan for next 7 days • Safe &amp; risky subjects
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 text-xs font-bold text-blue-600 dark:text-blue-400 group-hover:translate-x-1 transition-transform">
            <span>View</span>
            <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" />
            </svg>
          </div>
        </button>
      )}

      {/* View Toggle */}
      <div className="neu-inset p-1.5 rounded-2xl mb-3.5 flex gap-1.5">
        <button
          onClick={() => setViewMode('dashboard')}
          className={`flex-1 py-2 rounded-xl text-[11px] font-black uppercase tracking-wider transition-all duration-200 cursor-pointer ${
            viewMode === 'dashboard'
              ? 'neu-btn bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 font-black shadow-sm'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          Dashboard
        </button>
        <button
          onClick={() => setViewMode('timetable')}
          className={`flex-1 py-2 rounded-xl text-[11px] font-black uppercase tracking-wider transition-all duration-200 cursor-pointer ${
            viewMode === 'timetable'
              ? 'neu-btn bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 font-black shadow-sm'
              : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          Timetable
        </button>
      </div>

      {viewMode === 'dashboard' ? (
        <>
          {subjects.length > 0 && (
            <SemesterProgress
              semesterStartDate={settings.semesterStartDate}
              semesterEndDate={settings.semesterEndDate}
              records={records}
            />
          )}

          {subjects.length > 0 && semesterEnded && (
            <SemesterEndedSummaryCard
              subjects={subjects}
              records={records}
              settings={settings}
              onStartNewSemester={() => setShowArchiveModal(true)}
              onUpdateEndDate={async (nextDate) => {
                await setSettings({ ...settings, semesterEndDate: nextDate });
              }}
              onModalMessage={(title, message, type) =>
                setInfoModal({ isOpen: true, title, message, type })
              }
            />
          )}

          {/* Animated Bunk Meter Component */}
          {subjects.length > 0 && (
            <div className="mb-4">
              <BunkMeter
                percentage={overallStats.percentage}
                safeBunksTotal={overallStats.totalSafeBunks}
                classesNeededTotal={overallStats.classesNeededTotal}
                totalClasses={overallStats.totalClasses}
                totalAttended={overallStats.totalAttended}
                label={semesterEnded ? 'Final Attendance' : 'Overall Attendance'}
                isSemesterEnded={semesterEnded}
                thresholdPct={Math.round(settings.globalThreshold * 100)}
                warningBufferPct={Math.round(settings.warningBuffer * 100)}
              />
            </div>
          )}

          {/* Live Class Banner */}
          {liveClass && (
            <div className="bg-gradient-to-r from-emerald-600 to-teal-700 rounded-3xl p-6 mb-6 shadow-xl shadow-emerald-500/20 relative overflow-hidden text-white border border-emerald-400/30 animate-in fade-in slide-in-from-top duration-300">
              <div className="flex justify-between items-start mb-2">
                <div className="flex items-center gap-2">
                  <span className="relative flex h-3 w-3">
                    <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-200 opacity-75"></span>
                    <span className="relative inline-flex rounded-full h-3 w-3 bg-white"></span>
                  </span>
                  <span className="text-[10px] font-black uppercase tracking-widest text-emerald-100">CLASS IS LIVE NOW</span>
                </div>
                <span className="bg-white/20 text-white px-2.5 py-0.5 rounded-full text-[10px] font-bold">
                  Started at {liveClass.time}
                </span>
              </div>

              <h3 className="text-2xl font-black mb-2 truncate pr-4">{liveClass.subject.name}</h3>

              <div className="flex items-center justify-between">
                <span className="text-emerald-100 text-xs font-bold flex items-center gap-1.5">
                  <ThemedIcon name="history" size={16} className="text-emerald-200" />
                  Ends in {
                    (() => {
                      const currentMins = now.getHours() * 60 + now.getMinutes();
                      const remaining = liveClass.endMins - currentMins;
                      return remaining > 60 ? `${Math.floor(remaining / 60)}h ${remaining % 60}m` : `${remaining} mins`;
                    })()
                  }
                </span>
                <span className="text-[10px] text-emerald-200/80 italic font-medium flex items-center gap-1">
                  {liveClass.subject.isLab && <ThemedIcon name="lab" size={14} />}
                  {liveClass.subject.isLab ? 'Lab Session (2 hrs)' : 'Lecture Session (1 hr)'}
                </span>
              </div>
            </div>
          )}

          {/* Upcoming Next Banner */}
          {nextClass && (
            <div className="bg-blue-600 rounded-3xl p-6 mb-8 shadow-xl shadow-blue-500/20 relative overflow-hidden text-white">
              <div className="absolute -right-4 -top-4 w-24 h-24 bg-white/10 rounded-full blur-2xl"></div>
              <p className="text-blue-100 text-[10px] font-black uppercase tracking-widest mb-1">Upcoming Next</p>
              <h3 className="text-2xl font-black mb-1 truncate pr-12">{nextClass.subject.name}</h3>
              <div className="flex items-center gap-2">
                <span className="bg-white/20 px-2 py-1 rounded text-xs font-bold">{nextClass.time}</span>
                <span className="text-blue-100 text-xs font-medium">Starts in {
                  (() => {
                    const [h, m] = nextClass.time.split(':').map(Number);
                    const diff = (h * 60 + m) - (now.getHours() * 60 + now.getMinutes());
                    return diff > 60 ? `${Math.floor(diff/60)}h ${diff%60}m` : `${diff} mins`;
                  })()
                }</span>
              </div>
              <div className="absolute right-6 top-1/2 -translate-y-1/2 opacity-20">
                <ThemedIcon name="calendar" size={64} />
              </div>
            </div>
          )}

          <section id="your-subjects-section" className="space-y-4 scroll-mt-4">
            {/* Header & Count */}
            <div className="flex justify-between items-center gap-2">
              <div className="flex items-center gap-2 shrink-0">
                <h2 className="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase tracking-widest flex items-center gap-1.5 whitespace-nowrap">
                  Your Subjects
                  <HelpTooltip
                    title="Subject Cards"
                    content="Tap any subject to view detailed logs or adjust attendance history."
                  />
                </h2>
                <span className="bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[10px] font-black px-2 py-0.5 rounded-full whitespace-nowrap shrink-0 tabular-nums">
                  {filteredAndSortedSubjects.length} / {subjects.length}
                </span>
              </div>

              {/* Sort Selector Dropdown */}
              <div className="flex items-center gap-1.5 min-w-0">
                <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5 text-slate-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 4h13M3 8h9m-9 4h6m4 0l4-4m0 0l4 4m-4-4v12" />
                </svg>
                <select
                  aria-label="Sort subjects"
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as 'risk' | 'attendance_asc' | 'attendance_desc' | 'name')}
                  className="neu-flat-sm text-slate-700 dark:text-slate-200 text-[11px] font-bold rounded-xl px-2.5 py-1.5 outline-none cursor-pointer truncate max-w-[160px]"
                >
                  <option value="risk">Lowest Budget</option>
                  <option value="attendance_asc">Lowest Attendance %</option>
                  <option value="attendance_desc">Highest Attendance %</option>
                  <option value="name">Name (A-Z)</option>
                </select>
              </div>
            </div>

            {/* Quick Search & Filter Bar */}
            {subjects.length > 2 && (
              <div className="space-y-3">
                {/* Search Input */}
                <div className="relative">
                  <svg xmlns="http://www.w3.org/2000/svg" className="h-4 w-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                  </svg>
                  <input
                    type="text"
                    aria-label="Filter subjects by name, room, or faculty"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter by subject, room (e.g. 302), faculty..."
                    className="neu-input w-full pl-10 pr-9 py-2.5 rounded-2xl text-xs font-bold text-slate-900 dark:text-white placeholder:text-slate-400"
                  />
                  {searchQuery && (
                    <button
                      onClick={() => setSearchQuery('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 text-xs font-bold p-1 cursor-pointer"
                    >
                      &times;
                    </button>
                  )}
                </div>

                {/* Filter Chips */}
                <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-none">
                  {[
                    { id: 'all', label: 'All Subjects', count: filterCounts.all },
                    { id: 'danger', label: 'In Danger', count: filterCounts.danger },
                    { id: 'safe', label: 'Safe', count: filterCounts.safe },
                    { id: 'labs', label: 'Labs Only', count: filterCounts.labs }
                  ].map((tab) => {
                    const isActive = filterType === tab.id;
                    return (
                      <button
                        key={tab.id}
                        onClick={() => setFilterType(tab.id as 'all' | 'danger' | 'safe' | 'labs')}
                        className={`px-3.5 py-1.5 rounded-2xl text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-all duration-150 ${
                          isActive
                            ? 'neu-chip-active font-black'
                            : 'neu-chip text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                        }`}
                      >
                        <span>{tab.label}</span>
                        <span className={`text-[9px] px-1.5 py-0.5 rounded-full font-bold ${
                          isActive 
                            ? 'bg-blue-600/20 text-blue-600 dark:text-blue-400' 
                            : 'neu-inset text-slate-500'
                        }`}>
                          {tab.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Subject Cards Grid */}
            <div className="grid gap-3.5">
              {filteredAndSortedSubjects.length === 0 ? (
                <div className="neu-card rounded-3xl p-8 text-center space-y-2">
                  <div className="neu-inset w-12 h-12 rounded-2xl flex items-center justify-center mx-auto text-slate-400">
                    <svg xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9.172 16.172a4 4 0 015.656 0M9 10h.01M15 10h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  </div>
                  <p className="text-xs font-bold text-slate-700 dark:text-slate-300">No matching subjects found</p>
                  <p className="text-[10px] text-slate-400">Try clearing your search query or selecting a different filter tab.</p>
                  {(searchQuery || filterType !== 'all') && (
                    <button
                      onClick={() => {
                        setSearchQuery('');
                        setFilterType('all');
                      }}
                      className="mt-2 text-xs font-bold text-blue-500 hover:underline"
                    >
                      Reset Filters
                    </button>
                  )}
                </div>
              ) : (
                filteredAndSortedSubjects.map((subject, idx) => (
                  <SubjectCard
                    key={subject.id}
                    subject={subject}
                    stats={subjectStatsMap.get(subject.id)}
                    index={idx}
                    animateEntrance={animateCardEntrance}
                    onClick={() => onSelectSubject(subject)}
                    onEdit={() => handleEditClick(subject)}
                    onDelete={() => handleDeleteSubject(subject.id, subject.name)}
                  />
                ))
              )}
            </div>
          </section>
        </>
      ) : (
        <div className="space-y-4">
          {subjects.length > 0 && (
            <button
              type="button"
              onClick={() => setShowShareModal(true)}
              className="w-full neu-card rounded-3xl p-4 flex items-center justify-between gap-3 text-left border border-purple-500/20 active:scale-[0.98] transition-transform cursor-pointer"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl neu-inset flex items-center justify-center text-purple-500 shrink-0">
                  <Qr size={20} weight="Outline" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs font-black text-slate-900 dark:text-white uppercase tracking-wider truncate">
                    Share Section Timetable
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                    Send QR, link or .bunkcalc file offline to classmates
                  </p>
                </div>
              </div>
              <span className="neu-btn px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider text-purple-600 dark:text-purple-400 shrink-0">
                Share QR
              </span>
            </button>
          )}
          <Suspense fallback={<SkeletonLoader height="h-64" />}>
            <TimetableGrid />
          </Suspense>
        </div>
      )}

      {modalMode !== 'none' && (
        <Suspense fallback={<SkeletonLoader height="h-48" />}>
          <SubjectModal
            subject={editingSubject || undefined}
            onSave={handleSaveSubject}
            onCancel={() => {
              setModalMode('none');
              setEditingSubject(null);
            }}
          />
        </Suspense>
      )}

      {/* Weekly Strategy Modal */}
      <WeeklyStrategyModal
        isOpen={showWeeklyStrategy}
        onClose={() => setShowWeeklyStrategy(false)}
      />

      {deleteTarget && (
        <AppModal
          isOpen={true}
          title="Delete Subject"
          message={`Are you sure you want to delete ${deleteTarget.name}? All attendance records for this subject will be lost.`}
          type="confirm"
          confirmText="Delete"
          cancelText="Cancel"
          onConfirm={() => {
            deleteSubject(deleteTarget.id);
            setDeleteTarget(null);
          }}
          onCancel={() => setDeleteTarget(null)}
        />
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

      {showImportModal && (
        <Suspense fallback={<SkeletonLoader height="h-64" />}>
          <TimetableImportModal
            isOpen={showImportModal}
            onClose={() => setShowImportModal(false)}
            existingSubjects={subjects}
            existingRecordsCount={records.length}
            defaultThreshold={settings.globalThreshold}
            allowReplaceMode={true}
            onConfirmImport={async (imported, strategy) => {
              const notice = await executeTimetableImport(imported, strategy, {
                replaceAllSubjectsWithReset,
                mergeImportedSubjects,
                getStorageError: () => useSubjects.getState().storageError,
              });
              setInfoModal({ isOpen: true, ...notice });
            }}
          />
        </Suspense>
      )}

      {showShareModal && (
        <Suspense fallback={<SkeletonLoader height="h-64" />}>
          <ShareSectionModal
            isOpen={showShareModal}
            onClose={() => setShowShareModal(false)}
            subjects={subjects}
            onShowNotice={(notice) =>
              setInfoModal({ isOpen: true, ...notice })
            }
          />
        </Suspense>
      )}
    </div>
  );
};

export default Home;

