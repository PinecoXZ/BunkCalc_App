import { useEffect, useState, useCallback, useRef, Suspense, lazy } from 'react';
import { useSettings } from './store/useSettings';
import { useSubjects } from './store/useSubjects';
import { useAttendance } from './store/useAttendance';
import { migrateStorageIfNeeded, saveToStorage } from './lib/storage';
import Home from './pages/Home';
import Today from './pages/Today';
import Statistics from './pages/Statistics';
import BottomNav from './components/BottomNav';
import SplashScreen from './components/SplashScreen';
import SkeletonLoader from './components/SkeletonLoader';
import ErrorBoundary from './components/ErrorBoundary';
import type { TabType } from './components/BottomNav';
import type { Subject, AttendanceStatus } from './lib/types';
import { scheduleDailyClassReminders, initNotificationActionTypes, cancelAllNotifications } from './lib/notifications';
import { toISODateStr } from './lib/dateUtils';
import { useUpdateStore } from './store/useUpdateStore';
import { LocalNotifications } from '@capacitor/local-notifications';
import { v4 as uuidv4 } from 'uuid';
import { AppModal } from './components/AppModal';

// Views with background preloading
const Settings = lazy(() => import('./pages/Settings'));
const Setup = lazy(() => import('./pages/Setup'));
const SubjectDetail = lazy(() => import('./pages/SubjectDetail'));
const GlobalHistory = lazy(() => import('./pages/GlobalHistory'));
const OnboardingCarousel = lazy(() => import('./components/OnboardingCarousel'));
const CalendarView = lazy(() => import('./pages/CalendarView'));
const TimetableImportModal = lazy(() => import('./components/TimetableImportModal'));
import { WhatsNewFlashCard } from './components/WhatsNewFlashCard';
import { AppLockModal } from './components/AppLockModal';
import { UpdateBanner } from './components/UpdateBanner';
import { executeBackHandler } from './lib/backHandler';
import { APP_VERSION_NAME } from './lib/constants';
import { clearAppLockSuppression, shouldSuppressAppLock } from './lib/appLockBridge';
import { decodeSectionShareInput, isSectionSharePayload } from './lib/sectionShare';
import { normalizeLabSubjectsAndRecords } from './lib/scheduleUtils';
import { syncWidgetData } from './lib/widgetData';
import type { ExtractedTimetableResult } from './lib/timetableTypes';

function App() {
  const { settings, loadSettings, loadArchivedSemesters, storageError: settingsError, clearStorageError: clearSettingsError } = useSettings();
  const { loadSubjects, subjects, addMultipleSubjects, mergeImportedSubjects, replaceAllSubjectsWithReset, storageError: subjectsError, clearStorageError: clearSubjectsError } = useSubjects();
  const { loadRecords, records, storageError: attendanceError, clearStorageError: clearAttendanceError } = useAttendance();

  const activeStorageError = attendanceError || subjectsError || settingsError;
  const clearAllStorageErrors = useCallback(() => {
    clearAttendanceError();
    clearSubjectsError();
    clearSettingsError();
  }, [clearAttendanceError, clearSubjectsError, clearSettingsError]);

  // Splash & load state
  const [showSplash, setShowSplash] = useState(true);
  const [dataReady, setDataReady] = useState(false);
  const [homeVisible, setHomeVisible] = useState(false);     // controls fade-in opacity
  const [showWhatsNewFlashCard, setShowWhatsNewFlashCard] = useState(false);
  const [isAppLocked, setIsAppLocked] = useState(false);

  const [showOnboarding, setShowOnboarding] = useState(false);
  const [activeTab, setActiveTab] = useState<TabType>(() => {
    try {
      const urlParams = new URLSearchParams(window.location.search);
      const tabParam = urlParams.get('tab');
      if (tabParam === 'today' || tabParam === 'stats' || tabParam === 'settings') {
        return tabParam;
      }
    } catch {
      // ignore
    }
    return 'dashboard';
  });
  const [selectedSubject, setSelectedSubject] = useState<Subject | null>(null);
  const [showHistory, setShowHistory] = useState(false);
  const [showCalendar, setShowCalendar] = useState(false);
  const [pendingShareResult, setPendingShareResult] = useState<ExtractedTimetableResult | null>(null);
  const [shareModalInfo, setShareModalInfo] = useState<{
    title: string;
    message: string;
    type?: 'error' | 'alert' | 'success';
  } | null>(null);

  const currentViewKey = selectedSubject
    ? `subject:${selectedSubject.id}`
    : showHistory
      ? 'history'
      : showCalendar
        ? 'calendar'
        : `tab:${activeTab}`;

  const scrollPositionsRef = useRef<Map<string, number>>(new Map());
  const currentViewKeyRef = useRef<string>(currentViewKey);
  useEffect(() => {
    currentViewKeyRef.current = currentViewKey;
  }, [currentViewKey]);

  const saveCurrentScroll = useCallback(() => {
    scrollPositionsRef.current.set(currentViewKeyRef.current, window.scrollY);
  }, []);

  const navigateToTab = useCallback(
    (tab: TabType) => {
      if (tab === activeTab && !selectedSubject && !showHistory && !showCalendar) return;
      saveCurrentScroll();
      setSelectedSubject(null);
      setShowHistory(false);
      setShowCalendar(false);
      setActiveTab(tab);
    },
    [activeTab, selectedSubject, showHistory, showCalendar, saveCurrentScroll]
  );

  const openSubject = useCallback(
    (subject: Subject) => {
      saveCurrentScroll();
      setSelectedSubject(subject);
    },
    [saveCurrentScroll]
  );

  const closeSubject = useCallback(() => {
    saveCurrentScroll();
    setSelectedSubject(null);
  }, [saveCurrentScroll]);

  const openHistory = useCallback(() => {
    saveCurrentScroll();
    setShowHistory(true);
  }, [saveCurrentScroll]);

  const closeHistory = useCallback(() => {
    saveCurrentScroll();
    setShowHistory(false);
  }, [saveCurrentScroll]);

  const openCalendar = useCallback(() => {
    saveCurrentScroll();
    setShowCalendar(true);
  }, [saveCurrentScroll]);

  const closeCalendar = useCallback(() => {
    saveCurrentScroll();
    setShowCalendar(false);
  }, [saveCurrentScroll]);

  // Restore saved scroll position (or scroll to top for newly opened views) after view switch
  useEffect(() => {
    if (!dataReady || showSplash) return;
    const targetY = scrollPositionsRef.current.get(currentViewKey) ?? 0;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      window.scrollTo({ top: targetY, behavior: 'instant' as ScrollBehavior });
      raf2 = requestAnimationFrame(() => {
        if (Math.abs(window.scrollY - targetY) > 2) {
          window.scrollTo({ top: targetY, behavior: 'instant' as ScrollBehavior });
        }
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [currentViewKey, dataReady, showSplash]);

  const navStateRef = useRef({
    showSplash,
    selectedSubject,
    showHistory,
    showCalendar,
    activeTab,
  });

  useEffect(() => {
    navStateRef.current = {
      showSplash,
      selectedSubject,
      showHistory,
      showCalendar,
      activeTab,
    };
  }, [showSplash, selectedSubject, showHistory, showCalendar, activeTab]);

  // ── Back button handler (registered once; reads current nav state via ref) ──
  useEffect(() => {
    let cancelled = false;
    let backButtonListener: { remove: () => Promise<void> } | null = null;

    const setupBackButton = async () => {
      try {
        const { App: CapApp } = await import('@capacitor/app');
        const handle = await CapApp.addListener('backButton', () => {
          const state = navStateRef.current;
          if (state.showSplash) return; // ignore during splash

          // First check if any registered sub-view/modal handler consumed the back press
          if (executeBackHandler()) {
            return;
          }

          if (state.selectedSubject) {
            saveCurrentScroll();
            setSelectedSubject(null);
          } else if (state.showHistory) {
            saveCurrentScroll();
            setShowHistory(false);
          } else if (state.showCalendar) {
            saveCurrentScroll();
            setShowCalendar(false);
          } else if (state.activeTab !== 'dashboard') {
            saveCurrentScroll();
            setActiveTab('dashboard');
          } else {
            CapApp.exitApp();
          }
        });

        if (cancelled) {
          handle.remove().catch(() => {});
        } else {
          backButtonListener = handle;
        }
      } catch (err) {
        console.warn('Native backButton listener not supported:', err);
      }
    };

    setupBackButton();

    return () => {
      cancelled = true;
      backButtonListener?.remove().catch(() => {});
    };
  }, [saveCurrentScroll]);

  // ── Deep-link & shared section import listener (`bunkcalc://import?d=...`) ──
  useEffect(() => {
    let cancelled = false;
    let urlListener: { remove: () => Promise<void> } | null = null;

    const handleIncomingUrl = async (rawUrl: string | undefined | null) => {
      if (!rawUrl) return;
      try {
        const parsedUrl = new URL(rawUrl);
        if (parsedUrl.protocol === 'bunkcalc:' && parsedUrl.hostname === 'open') {
          const targetTab = parsedUrl.searchParams.get('tab');
          if (
            targetTab === 'dashboard' ||
            targetTab === 'today' ||
            targetTab === 'stats' ||
            targetTab === 'settings'
          ) {
            if (!cancelled) {
              setSelectedSubject(null);
              setShowHistory(false);
              setShowCalendar(false);
              setActiveTab(targetTab);
            }
          }
          return;
        }
      } catch {
        // Not a URL — fall through to section share check
      }

      if (!isSectionSharePayload(rawUrl)) return;
      try {
        const decoded = await decodeSectionShareInput(rawUrl);
        if (!cancelled) {
          setPendingShareResult(decoded);
        }
      } catch (err: unknown) {
        if (!cancelled) {
          setShareModalInfo({
            title: 'Invalid Share Link',
            message:
              err instanceof Error
                ? err.message
                : 'Could not decode this section timetable link.',
            type: 'error',
          });
        }
      }
    };

    try {
      if (window.location.search) {
        const params = new URLSearchParams(window.location.search);
        const queryShare = params.get('d') || params.get('import');
        if (queryShare && isSectionSharePayload(queryShare)) {
          void handleIncomingUrl(queryShare);
        }
      }
    } catch {
      // ignore malformed URL query string
    }

    const setupDeepLinks = async () => {
      try {
        const { App: CapApp } = await import('@capacitor/app');
        const launch = await CapApp.getLaunchUrl().catch(() => null);
        if (launch?.url) {
          await handleIncomingUrl(launch.url);
        }
        const listener = await CapApp.addListener('appUrlOpen', (event) => {
          void handleIncomingUrl(event.url);
        });
        if (cancelled) {
          listener.remove().catch(() => {});
        } else {
          urlListener = listener;
        }
      } catch {
        // Capacitor App plugin not available in pure browser context
      }
    };

    void setupDeepLinks();

    return () => {
      cancelled = true;
      urlListener?.remove().catch(() => {});
    };
  }, []);

  // ── Load data in parallel with splash animation ──
  useEffect(() => {
    let cancelled = false;
    let actionListener: { remove: () => Promise<void> } | null = null;
    let initSucceeded = false;
    let resolveInit!: () => void;
    const initDone = new Promise<void>((res) => {
      resolveInit = res;
    });

    const init = async () => {
      try {
        await migrateStorageIfNeeded();
        await Promise.all([
          loadSettings(),
          loadSubjects(),
          loadRecords(),
          loadArchivedSemesters(),
        ]);
        initSucceeded = true;

        let currentSubjects = useSubjects.getState().subjects;
        const currentSettings = useSettings.getState().settings;
        let currentRecords = useAttendance.getState().records;

        // Heal any legacy/imported 2-hour labs saved as consecutive 1-hour slots
        const normalizedLabState = normalizeLabSubjectsAndRecords(
          currentSubjects,
          currentRecords
        );
        if (normalizedLabState.changedSubjects) {
          currentSubjects = normalizedLabState.subjects;
          useSubjects.setState({ subjects: currentSubjects });
          await saveToStorage('subjects', currentSubjects).catch((e) =>
            console.warn('Failed to persist normalized lab subjects:', e)
          );
        }
        if (normalizedLabState.changedRecords) {
          currentRecords = normalizedLabState.records;
          useAttendance.setState({ records: currentRecords });
          await saveToStorage('attendance_records', currentRecords).catch((e) =>
            console.warn('Failed to persist deduplicated lab records:', e)
          );
        }

        if (!cancelled && currentSettings.appLockEnabled && currentSettings.appLockPin) {
          setIsAppLocked(true);
        }

        try {
          await initNotificationActionTypes();

          if (currentSubjects.length > 0) {
            await scheduleDailyClassReminders(currentSubjects, currentSettings, currentRecords);
          } else {
            await cancelAllNotifications();
          }
          await syncWidgetData(currentSubjects, currentRecords, currentSettings);
        } catch (notifErr) {
          console.warn('Notification initialization failed:', notifErr);
        }

        if (currentSubjects.length === 0) {
          try {
            if (!localStorage.getItem('bunkcalc_last_seen_version')) {
              localStorage.setItem('bunkcalc_last_seen_version', APP_VERSION_NAME);
            }
          } catch {
            // ignore
          }
        }

        if (!cancelled && currentSubjects.length === 0 && useSettings.getState().archivedSemesters.length === 0) {
          setShowOnboarding(true);
        }

        if (currentSettings.autoUpdateCheck !== false) {
          useUpdateStore.getState().checkForUpdates();
        }
      } catch (err) {
        console.error('Initialization failed:', err);
      } finally {
        resolveInit();
        if (!cancelled) {
          setDataReady(true);
        }
      }

      // Preload Settings chunk quietly in the background so opening it is instantaneous
      if (!cancelled && typeof window !== 'undefined') {
        setTimeout(() => {
          import('./pages/Settings').catch(() => {});
        }, 1000);
      }
    };
    init();

    const setupActionListener = async () => {
      try {
        const handle = await LocalNotifications.addListener('localNotificationActionPerformed', async (action) => {
          const actionId = action.actionId;
          const subjectId = action.notification.extra?.subjectId;
          const slot = typeof action.notification.extra?.slot === 'string' ? action.notification.extra.slot : undefined;

          if (subjectId && (actionId === 'mark_present' || actionId === 'mark_absent' || actionId === 'mark_cancelled')) {
            await initDone;
            if (!initSucceeded) return;
            const status: AttendanceStatus = actionId === 'mark_present' ? 'present' : actionId === 'mark_absent' ? 'absent' : 'cancelled';
            const todayStr = toISODateStr(new Date());
            await useAttendance.getState().markAttendance({
              id: uuidv4(),
              subjectId,
              date: todayStr,
              slot,
              status,
            });
          }
        });
        if (cancelled) {
          handle.remove().catch(() => {});
        } else {
          actionListener = handle;
        }
      } catch (err) {
        console.warn('LocalNotification action listener not supported:', err);
      }
    };
    setupActionListener();

    return () => {
      cancelled = true;
      actionListener?.remove().catch(() => {});
    };
  }, [loadSettings, loadSubjects, loadRecords, loadArchivedSemesters]);

  // ── App Lock Background / Resume Lifecycle ──
  useEffect(() => {
    if (!settings?.appLockEnabled || !settings?.appLockPin) {
      return;
    }

    let cancelled = false;
    let stateListener: { remove: () => Promise<void> } | null = null;

    const setupAppStateListener = async () => {
      try {
        const { App: CapApp } = await import('@capacitor/app');
        const handle = await CapApp.addListener('appStateChange', (state) => {
          if (state.isActive) {
            clearAppLockSuppression();
            return;
          }
          if (!shouldSuppressAppLock() && settings?.appLockEnabled && settings?.appLockPin) {
            setIsAppLocked(true);
          }
        });
        if (cancelled) {
          handle.remove().catch(() => {});
        } else {
          stateListener = handle;
        }
      } catch (err) {
        console.warn('Native appStateChange listener not supported:', err);
      }
    };
    setupAppStateListener();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        clearAppLockSuppression();
        return;
      }
      if (
        document.visibilityState === 'hidden' &&
        !shouldSuppressAppLock() &&
        settings?.appLockEnabled &&
        settings?.appLockPin
      ) {
        setIsAppLocked(true);
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      cancelled = true;
      stateListener?.remove().catch(() => {});
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [settings?.appLockEnabled, settings?.appLockPin]);

  const handleUnlock = useCallback(() => {
    setIsAppLocked(false);
  }, []);

  // ── Splash complete callback ──
  const handleSplashComplete = useCallback(() => {
    setShowSplash(false);
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        setHomeVisible(true);
        // Show What's New flash card ONLY ONCE after user updates app
        try {
          const lastSeen = localStorage.getItem('bunkcalc_last_seen_version');
          const currentSubjects = useSubjects.getState().subjects;
          if (lastSeen !== APP_VERSION_NAME && currentSubjects.length > 0) {
            setShowWhatsNewFlashCard(true);
          }
        } catch {
          // ignore
        }
      });
    });
  }, []);

  const isLockOverlayActive = Boolean(
    settings?.appLockEnabled && settings?.appLockPin && isAppLocked && dataReady && !showSplash
  );

  // If data hasn't loaded yet AND splash finished, show a minimal loader
  if (!dataReady && !showSplash) {
    return (
      <div className="flex flex-col items-center justify-center min-h-screen bg-[#eef1f7] dark:bg-[#0f1218] text-slate-900 dark:text-white gap-6 p-8">
        <div className="text-2xl font-bold animate-pulse italic text-blue-500">BunkCalc</div>
      </div>
    );
  }

  return (
    <>
      <ErrorBoundary>
        {/* Splash overlay – sits above everything */}
        {showSplash && <SplashScreen onComplete={handleSplashComplete} />}

        {/* Main app content – starts hidden, fades in over 300ms */}
        {dataReady && (
          <div
            aria-hidden={isLockOverlayActive}
            inert={isLockOverlayActive}
            style={{
              opacity: homeVisible ? 1 : 0,
              transition: 'opacity 300ms ease-in',
            }}
            className="min-h-screen bg-[#eef1f7] dark:bg-[#0f1218] text-slate-800 dark:text-slate-100 transition-colors duration-300 pt-safe pb-24"
          >
            <UpdateBanner />
            <div className="max-w-2xl mx-auto w-full">
              <Suspense fallback={<div className="p-6"><SkeletonLoader height="h-64" /></div>}>
                {showOnboarding && subjects.length === 0 ? (
                  <OnboardingCarousel onComplete={() => setShowOnboarding(false)} />
                ) : subjects.length === 0 ? (
                  <Setup />
                ) : (
                  <>
                    {renderMainContent()}
                    {!selectedSubject && !showHistory && !showCalendar && (
                      <BottomNav activeTab={activeTab} setActiveTab={navigateToTab} />
                    )}
                  </>
                )}
              </Suspense>
            </div>
          </div>
        )}

        {/* What's New Flash Card - Appears only once after app update */}
        {showWhatsNewFlashCard && !isLockOverlayActive && (
          <WhatsNewFlashCard
            isOpen={true}
            onClose={() => {
              try {
                localStorage.setItem('bunkcalc_last_seen_version', APP_VERSION_NAME);
              } catch {
                // ignore
              }
              setShowWhatsNewFlashCard(false);
            }}
          />
        )}

        {/* Security PIN & Fingerprint Lock Overlay */}
        {isLockOverlayActive && settings?.appLockPin && (
          <AppLockModal
            correctPin={settings.appLockPin}
            biometricsEnabled={settings?.biometricsEnabled !== false}
            onSuccess={handleUnlock}
          />
        )}

        {/* Storage Error Alert */}
        {activeStorageError && (
          <AppModal
            isOpen={true}
            title="Storage Error"
            message={activeStorageError}
            type="error"
            confirmText="OK"
            onConfirm={clearAllStorageErrors}
          />
        )}

        {/* Shared Section Deep-Link Review & Import */}
        {pendingShareResult && dataReady && !showSplash && !isLockOverlayActive && (
          <Suspense fallback={<SkeletonLoader height="h-64" />}>
            <TimetableImportModal
              isOpen={true}
              initialResult={pendingShareResult}
              onClose={() => setPendingShareResult(null)}
              existingSubjects={subjects}
              existingRecordsCount={records.length}
              defaultThreshold={settings?.globalThreshold ?? 0.75}
              allowReplaceMode={subjects.length > 0}
              onConfirmImport={async (imported, strategy) => {
                if (subjects.length === 0) {
                  await addMultipleSubjects(imported);
                  const err = useSubjects.getState().storageError;
                  if (err) throw new Error(err);
                  setShowOnboarding(false);
                  setShareModalInfo({
                    title: 'Section Timetable Loaded',
                    message: `Imported ${imported.length} shared subject(s) into your timetable.`,
                    type: 'success',
                  });
                  return;
                }
                if (strategy === 'replace') {
                  const ok = await replaceAllSubjectsWithReset(imported);
                  if (!ok) {
                    throw new Error(useSubjects.getState().storageError || 'Failed to replace timetable.');
                  }
                  setShareModalInfo({
                    title: 'Timetable Replaced',
                    message: `Loaded ${imported.length} subject(s) from shared section timetable.`,
                    type: 'success',
                  });
                  return;
                }
                const res = await mergeImportedSubjects(imported);
                if (!res.ok) {
                  throw new Error(useSubjects.getState().storageError || 'Failed to import timetable.');
                }
                setShareModalInfo({
                  title: 'Timetable Imported',
                  message: `Added ${res.added} new subject(s) and updated ${res.merged} existing subject(s).`,
                  type: 'success',
                });
              }}
            />
          </Suspense>
        )}

        {shareModalInfo && (
          <AppModal
            isOpen={true}
            title={shareModalInfo.title}
            message={shareModalInfo.message}
            type={shareModalInfo.type}
            confirmText="OK"
            onConfirm={() => setShareModalInfo(null)}
          />
        )}
      </ErrorBoundary>
    </>
  );

  function renderMainContent() {
    if (selectedSubject) {
      return (
        <SubjectDetail
          subject={selectedSubject}
          onBack={closeSubject}
          onOpenToday={() => navigateToTab('today')}
        />
      );
    }

    if (showHistory) {
      return <GlobalHistory onBack={closeHistory} onOpenToday={() => navigateToTab('today')} />;
    }

    if (showCalendar) {
      return <CalendarView onBack={closeCalendar} />;
    }

    switch (activeTab) {
      case 'dashboard':
        return <Home onSelectSubject={openSubject} onOpenCalendar={openCalendar} />;
      case 'today':
        return <Today />;
      case 'stats':
        return <Statistics onOpenHistory={openHistory} onOpenToday={() => navigateToTab('today')} />;
      case 'settings':
        return <Settings />;
      default:
        return <Home onSelectSubject={openSubject} onOpenCalendar={openCalendar} />;
    }
  }
}

export default App;
