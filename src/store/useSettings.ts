import { create } from 'zustand';
import type { AppSettings, ArchivedSemester, Holiday } from '../lib/types';
import { saveToStorage, getFromStorage } from '../lib/storage';
import { deduplicateHolidays } from '../lib/importActions';
import { hashPin, isHashedPin } from '../lib/pinUtils';
import { syncNotificationsAndWidgets } from './syncHelpers';
import { useSubjects } from './useSubjects';
import { useAttendance } from './useAttendance';

interface SettingsState {
  settings: AppSettings;
  archivedSemesters: ArchivedSemester[];
  storageError: string | null;
  clearStorageError: () => void;
  setSettings: (settings: AppSettings) => Promise<void>;
  addHoliday: (holiday: Holiday) => Promise<void>;
  addMultipleHolidays: (holidays: Holiday[]) => Promise<void>;
  applyCalendarImport: (
    holidays: Holiday[],
    semesterEndDate?: string
  ) => Promise<{ addedCount: number; updatedEndDate: boolean }>;
  updateHoliday: (holiday: Holiday) => Promise<void>;
  deleteHoliday: (id: string) => Promise<void>;
  loadSettings: () => Promise<void>;
  loadArchivedSemesters: () => Promise<void>;
  archiveSemester: (semester: ArchivedSemester) => Promise<void>;
  deleteArchivedSemester: (id: string) => Promise<void>;
}

const defaultSettings: AppSettings = {
  semesterEndDate: `${new Date().getFullYear()}-12-31`,
  globalThreshold: 0.75,
  warningBuffer: 0.05,
  notificationsEnabled: true,
  preClassReminder: true,
  postClassReminder: true,
  sundaySummaryNotification: true,
  dailyScheduleDigest: true,
  dailyDigestTime: '07:30',
  reminderMinutesBefore: 10,
  holidayMode: false,
  hapticsEnabled: true,
  theme: 'dark',
  themeAccent: 'blue',
  toneMode: 'standard',
  autoUpdateCheck: true,
  holidays: [],
};

function affectsScheduleOrNotifications(prev: AppSettings, next: AppSettings): boolean {
  return (
    prev.semesterEndDate !== next.semesterEndDate ||
    prev.globalThreshold !== next.globalThreshold ||
    prev.warningBuffer !== next.warningBuffer ||
    prev.notificationsEnabled !== next.notificationsEnabled ||
    prev.preClassReminder !== next.preClassReminder ||
    prev.postClassReminder !== next.postClassReminder ||
    prev.sundaySummaryNotification !== next.sundaySummaryNotification ||
    prev.dailyScheduleDigest !== next.dailyScheduleDigest ||
    prev.dailyDigestTime !== next.dailyDigestTime ||
    prev.reminderMinutesBefore !== next.reminderMinutesBefore ||
    prev.holidayMode !== next.holidayMode ||
    prev.toneMode !== next.toneMode ||
    prev.holidays !== next.holidays
  );
}

async function persistAndSyncSettings(
  updatedSettings: AppSettings,
  previousSettings: AppSettings,
  errorMessage: string,
  set: (partial: Partial<SettingsState>) => void,
  options?: { syncTheme?: boolean }
): Promise<boolean> {
  set({ settings: updatedSettings, storageError: null });
  try {
    await saveToStorage('app_settings', updatedSettings);
  } catch (err) {
    console.error('Failed to persist app_settings:', err);
    set({ settings: previousSettings, storageError: errorMessage });
    return false;
  }

  if (options?.syncTheme) {
    applyTheme(updatedSettings.theme, updatedSettings.themeAccent);
  }

  if (affectsScheduleOrNotifications(previousSettings, updatedSettings)) {
    try {
      await syncNotificationsAndWidgets(
        useSubjects.getState().subjects,
        updatedSettings,
        useAttendance.getState().records
      );
    } catch (err) {
      console.warn('Failed to sync reminders on settings change:', err);
    }
  }
  return true;
}

export const useSettings = create<SettingsState>((set, get) => ({
  settings: defaultSettings,
  archivedSemesters: [],
  storageError: null,
  clearStorageError: () => set({ storageError: null }),
  setSettings: async (settings) => {
    await persistAndSyncSettings(
      settings,
      get().settings,
      'Failed to save settings to device storage.',
      set,
      { syncTheme: true }
    );
  },
  addHoliday: async (holiday) => {
    const currentSettings = get().settings;
    const updatedSettings: AppSettings = {
      ...currentSettings,
      holidays: [...(currentSettings.holidays || []), holiday],
    };
    await persistAndSyncSettings(
      updatedSettings,
      currentSettings,
      'Failed to save holiday to device storage.',
      set
    );
  },
  addMultipleHolidays: async (holidaysToAdd) => {
    if (holidaysToAdd.length === 0) return;
    const currentSettings = get().settings;
    const updatedSettings: AppSettings = {
      ...currentSettings,
      holidays: [...(currentSettings.holidays || []), ...holidaysToAdd],
    };
    await persistAndSyncSettings(
      updatedSettings,
      currentSettings,
      'Failed to save holidays to device storage.',
      set
    );
  },
  applyCalendarImport: async (holidaysToAdd, semesterEndDate) => {
    const currentSettings = get().settings;
    const unique = deduplicateHolidays(holidaysToAdd, currentSettings.holidays || []);
    const updatedEndDate = Boolean(
      semesterEndDate && semesterEndDate !== currentSettings.semesterEndDate
    );
    if (unique.length === 0 && !updatedEndDate) {
      return { addedCount: 0, updatedEndDate: false };
    }

    const updatedSettings: AppSettings = {
      ...currentSettings,
      holidays: [...(currentSettings.holidays || []), ...unique],
      ...(semesterEndDate ? { semesterEndDate } : {}),
    };
    await persistAndSyncSettings(
      updatedSettings,
      currentSettings,
      'Failed to save imported calendar data to device storage.',
      set
    );
    return { addedCount: unique.length, updatedEndDate };
  },
  updateHoliday: async (holiday) => {
    const currentSettings = get().settings;
    const updatedSettings: AppSettings = {
      ...currentSettings,
      holidays: (currentSettings.holidays || []).map((h) =>
        h.id === holiday.id ? holiday : h
      ),
    };
    await persistAndSyncSettings(
      updatedSettings,
      currentSettings,
      'Failed to update holiday in device storage.',
      set
    );
  },
  deleteHoliday: async (id) => {
    const currentSettings = get().settings;
    const updatedSettings: AppSettings = {
      ...currentSettings,
      holidays: (currentSettings.holidays || []).filter((h) => h.id !== id),
    };
    await persistAndSyncSettings(
      updatedSettings,
      currentSettings,
      'Failed to delete holiday from device storage.',
      set
    );
  },
  loadSettings: async () => {
    const stored = await getFromStorage<AppSettings>('app_settings');
    if (stored) {
      let merged: AppSettings = { ...defaultSettings, ...stored, holidays: stored.holidays || [] };
      if (merged.appLockPin && !isHashedPin(merged.appLockPin)) {
        const hashed = await hashPin(merged.appLockPin);
        merged = { ...merged, appLockPin: hashed };
        try {
          await saveToStorage('app_settings', merged);
        } catch (err) {
          console.warn('Failed to migrate legacy PIN hash:', err);
        }
      }
      set({ settings: merged });
      applyTheme(merged.theme, merged.themeAccent);
    } else {
      applyTheme(defaultSettings.theme, defaultSettings.themeAccent);
    }
  },
  loadArchivedSemesters: async () => {
    const stored = await getFromStorage<ArchivedSemester[]>('archived_semesters');
    if (stored) set({ archivedSemesters: stored });
  },
  archiveSemester: async (semester) => {
    const current = get().archivedSemesters;
    const updated = [...current, semester];
    set({ archivedSemesters: updated, storageError: null });
    try {
      await saveToStorage('archived_semesters', updated);
    } catch (err) {
      console.error('Failed to persist archived_semesters:', err);
      set({ archivedSemesters: current, storageError: 'Failed to archive semester to device storage.' });
      throw err;
    }
  },
  deleteArchivedSemester: async (id) => {
    const current = get().archivedSemesters;
    const updated = current.filter(s => s.id !== id);
    set({ archivedSemesters: updated, storageError: null });
    try {
      await saveToStorage('archived_semesters', updated);
    } catch (err) {
      console.error('Failed to persist archived_semesters:', err);
      set({ archivedSemesters: current, storageError: 'Failed to delete archived semester.' });
    }
  },
}));

let systemThemeMediaListener: ((e: MediaQueryListEvent) => void) | null = null;

function applyTheme(theme: AppSettings['theme'], accent: AppSettings['themeAccent'] = 'blue') {
  const root = window.document.documentElement;
  
  // Clean up previous system theme listener if any
  if (systemThemeMediaListener) {
    window.matchMedia('(prefers-color-scheme: dark)').removeEventListener('change', systemThemeMediaListener);
    systemThemeMediaListener = null;
  }

  if (theme === 'system') {
    const listener = (e: MediaQueryListEvent) => {
      const rootEl = window.document.documentElement;
      if (e.matches) {
        rootEl.classList.add('dark');
      } else {
        rootEl.classList.remove('dark');
      }
    };
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', listener);
    systemThemeMediaListener = listener;
  }

  const isDark = theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
  
  if (isDark) {
    root.classList.add('dark');
  } else {
    root.classList.remove('dark');
  }

  root.classList.remove('accent-blue', 'accent-purple', 'accent-emerald', 'accent-amber', 'accent-rose');
  root.classList.add(`accent-${accent || 'blue'}`);
}

