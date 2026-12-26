import { create } from 'zustand';
import type { Subject } from '../lib/types';
import { normalizeSubjectSchedule } from '../lib/scheduleUtils';
import { mergeSubjectLists } from '../lib/importActions';
import { saveToStorage, getFromStorage } from '../lib/storage';
import { cancelAllNotifications, cancelSubjectNotifications } from '../lib/notifications';
import { syncNotificationsAndWidgets } from './syncHelpers';
import { useAttendance } from './useAttendance';
import { useSettings } from './useSettings';

interface SubjectsState {
  subjects: Subject[];
  storageError: string | null;
  clearStorageError: () => void;
  addSubject: (subject: Subject) => Promise<void>;
  addMultipleSubjects: (subjects: Subject[]) => Promise<void>;
  mergeImportedSubjects: (subjects: Subject[]) => Promise<{ ok: boolean; added: number; merged: number }>;
  replaceAllSubjectsWithReset: (subjects: Subject[]) => Promise<boolean>;
  updateSubject: (subject: Subject) => Promise<void>;
  updateAllSubjectsThreshold: (threshold: number) => Promise<void>;
  deleteSubject: (id: string) => Promise<void>;
  loadSubjects: () => Promise<void>;
}

async function persistSubjectsAndSync(
  nextSubjects: Subject[],
  previousSubjects: Subject[],
  errorMessage: string,
  set: (partial: Partial<SubjectsState>) => void,
  onBeforeSync?: () => Promise<void>
): Promise<boolean> {
  set({ subjects: nextSubjects, storageError: null });
  try {
    await saveToStorage('subjects', nextSubjects);
  } catch (err) {
    console.error('Failed to persist subjects:', err);
    set({ subjects: previousSubjects, storageError: errorMessage });
    return false;
  }

  if (onBeforeSync) {
    try {
      await onBeforeSync();
    } catch (err) {
      console.error('Post-persist subject side effect failed:', err);
    }
  }

  try {
    await syncNotificationsAndWidgets(
      nextSubjects,
      useSettings.getState().settings,
      useAttendance.getState().records
    );
  } catch (err) {
    console.error('Failed to reschedule notifications after subject change:', err);
  }
  return true;
}

export const useSubjects = create<SubjectsState>((set, get) => ({
  subjects: [],
  storageError: null,
  clearStorageError: () => set({ storageError: null }),
  addSubject: async (subject) => {
    const cleanSubject = normalizeSubjectSchedule(subject);
    const previous = get().subjects;
    await persistSubjectsAndSync(
      [...previous, cleanSubject],
      previous,
      'Failed to save subject to device storage.',
      set
    );
  },
  addMultipleSubjects: async (subjectsToAdd) => {
    if (subjectsToAdd.length === 0) return;
    const cleanIncoming = subjectsToAdd.map(normalizeSubjectSchedule);
    const previous = get().subjects;
    await persistSubjectsAndSync(
      [...previous, ...cleanIncoming],
      previous,
      'Failed to save subjects to device storage.',
      set
    );
  },
  mergeImportedSubjects: async (incoming) => {
    if (incoming.length === 0) return { ok: true, added: 0, merged: 0 };
    const previous = get().subjects;
    const { subjects: nextSubjects, added, merged } = mergeSubjectLists(previous, incoming);
    const ok = await persistSubjectsAndSync(
      nextSubjects,
      previous,
      'Failed to save imported subjects to device storage.',
      set
    );
    return ok ? { ok: true, added, merged } : { ok: false, added: 0, merged: 0 };
  },
  replaceAllSubjectsWithReset: async (incomingSubjects) => {
    const cleanNext = incomingSubjects.map(normalizeSubjectSchedule);
    const previous = get().subjects;
    set({ subjects: cleanNext, storageError: null });
    try {
      await saveToStorage('subjects', cleanNext);
    } catch (err) {
      console.error('Failed to persist replacement subjects:', err);
      set({ subjects: previous, storageError: 'Failed to save imported timetable to device storage.' });
      return false;
    }

    const recordsCleared = await useAttendance.getState().clearAllRecords();
    if (!recordsCleared) {
      try {
        await saveToStorage('subjects', previous);
      } catch (rollbackErr) {
        console.error('Failed to rollback subjects after clearAllRecords failure:', rollbackErr);
      }
      set({
        subjects: previous,
        storageError: 'Failed to clear previous attendance records during timetable replace.',
      });
      return false;
    }

    try {
      await cancelAllNotifications();
      await syncNotificationsAndWidgets(cleanNext, useSettings.getState().settings, []);
    } catch (err) {
      console.error('Failed to reset notifications after replacing timetable:', err);
    }

    return true;
  },
  updateSubject: async (subject) => {
    const cleanSubject = normalizeSubjectSchedule(subject);
    const previous = get().subjects;
    await persistSubjectsAndSync(
      previous.map((s) => (s.id === cleanSubject.id ? cleanSubject : s)),
      previous,
      'Failed to update subject in device storage.',
      set
    );
  },
  updateAllSubjectsThreshold: async (threshold) => {
    const previous = get().subjects;
    await persistSubjectsAndSync(
      previous.map((s) => ({ ...s, threshold })),
      previous,
      'Failed to update subject thresholds in device storage.',
      set
    );
  },
  deleteSubject: async (id) => {
    const previous = get().subjects;
    const ok = await persistSubjectsAndSync(
      previous.filter((s) => s.id !== id),
      previous,
      'Failed to delete subject from device storage.',
      set
    );
    if (!ok) return;

    const recordsDeleted = await useAttendance.getState().deleteRecordsForSubject(id);
    if (!recordsDeleted) {
      try {
        await saveToStorage('subjects', previous);
      } catch (rollbackErr) {
        console.error('Failed to rollback subjects after record cleanup failure:', rollbackErr);
      }
      set({
        subjects: previous,
        storageError: 'Failed to delete attendance records for this subject.',
      });
      return;
    }

    try {
      await cancelSubjectNotifications(id);
    } catch (err) {
      console.error('Failed to cancel notifications for deleted subject:', err);
    }
  },
  loadSubjects: async () => {
    const stored = await getFromStorage<Subject[]>('subjects');
    if (stored) set({ subjects: stored });
  },
}));
