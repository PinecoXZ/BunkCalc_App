import { create } from 'zustand';
import type { AttendanceRecord } from '../lib/types';
import { saveToStorage, getFromStorage } from '../lib/storage';
import { handleAttendanceAlerts } from '../lib/notifications';
import { syncNotificationsAndWidgets } from './syncHelpers';
import { useSubjects } from './useSubjects';
import { useSettings } from './useSettings';

interface ActionEntry {
  record: AttendanceRecord;
  previousRecord: AttendanceRecord | null; // null if no prior record for that subject+date+slot
}

type LastAction =
  | { type: 'single'; record: AttendanceRecord; previousRecord: AttendanceRecord | null }
  | { type: 'batch'; entries: ActionEntry[] };

interface AttendanceState {
  records: AttendanceRecord[];
  lastAction: LastAction | null;
  storageError: string | null;
  clearStorageError: () => void;
  markAttendance: (record: AttendanceRecord) => Promise<void>;
  markMultipleAttendance: (records: AttendanceRecord[]) => Promise<void>;
  unmarkAttendance: (id: string) => Promise<void>;
  unmarkMultipleAttendance: (recordIds: string[]) => Promise<void>;
  undoLastAction: () => Promise<void>;
  clearLastAction: () => void;
  loadRecords: () => Promise<void>;
  deleteRecordsForSubject: (subjectId: string) => Promise<boolean>;
  clearAllRecords: () => Promise<boolean>;
}

async function persistRecords(
  records: AttendanceRecord[],
  previousState: { records: AttendanceRecord[]; lastAction: LastAction | null },
  errorMessage: string,
  set: (partial: Partial<AttendanceState>) => void
): Promise<boolean> {
  try {
    await saveToStorage('attendance_records', records);
    return true;
  } catch (err) {
    console.error('Failed to persist attendance_records:', err);
    set({
      records: previousState.records,
      lastAction: previousState.lastAction,
      storageError: errorMessage,
    });
    return false;
  }
}

const matchesRecordTarget = (existing: AttendanceRecord, target: AttendanceRecord): boolean => {
  if (existing.id === target.id) return true;
  if (existing.subjectId !== target.subjectId || existing.date !== target.date) return false;
  if (!target.slot && !existing.slot) return true;
  return existing.slot === target.slot;
};

export const useAttendance = create<AttendanceState>((set, get) => ({
  records: [],
  lastAction: null,
  storageError: null,
  clearStorageError: () => set({ storageError: null }),
  markAttendance: async (record) => {
    const previousState = { records: get().records, lastAction: get().lastAction };
    let oldRecords: AttendanceRecord[] = [];
    let newRecords: AttendanceRecord[] = [];
    let previousRecord: AttendanceRecord | null = null;
    
    set((state) => {
      oldRecords = state.records;
      previousRecord = oldRecords.find(r => matchesRecordTarget(r, record)) || null;
      const filtered = oldRecords.filter(r => !matchesRecordTarget(r, record));
      newRecords = [...filtered, record];
      return { 
        records: newRecords,
        lastAction: { type: 'single', record, previousRecord },
        storageError: null,
      };
    });

    const ok = await persistRecords(
      newRecords,
      previousState,
      'Failed to save attendance record to device storage.',
      set
    );
    if (!ok) return;

    // Advanced Notifications logic
    const allSubjects = useSubjects.getState().subjects;
    const settings = useSettings.getState().settings;
    const subject = allSubjects.find(s => s.id === record.subjectId);
    if (subject) {
      try {
        await handleAttendanceAlerts(
          subject,
          oldRecords,
          newRecords,
          settings,
          record.slot
        );
      } catch (err) {
        console.warn('Failed to handle attendance alerts:', err);
      }
    }
    // Re-sync scheduled class reminders and widgets to ensure marked classes are updated
    await syncNotificationsAndWidgets(allSubjects, settings, newRecords);
  },
  markMultipleAttendance: async (newEntries) => {
    if (newEntries.length === 0) return;
    const previousState = { records: get().records, lastAction: get().lastAction };
    let oldRecords: AttendanceRecord[] = [];
    let updatedRecords: AttendanceRecord[] = [];

    set((state) => {
      oldRecords = state.records;
      const entries: ActionEntry[] = newEntries.map((entry) => ({
        record: entry,
        previousRecord: oldRecords.find(r => matchesRecordTarget(r, entry)) || null,
      }));
      const remaining = oldRecords.filter(
        r => !newEntries.some(entry => matchesRecordTarget(r, entry))
      );
      updatedRecords = [...remaining, ...newEntries];
      return {
        records: updatedRecords,
        lastAction: { type: 'batch', entries },
        storageError: null,
      };
    });

    const ok = await persistRecords(
      updatedRecords,
      previousState,
      'Failed to save attendance records to device storage.',
      set
    );
    if (!ok) return;

    const allSubjects = useSubjects.getState().subjects;
    const settings = useSettings.getState().settings;

    const alertedSubjectIds = new Set<string>();
    for (const entry of newEntries) {
      const subject = allSubjects.find(s => s.id === entry.subjectId);
      if (subject && !alertedSubjectIds.has(subject.id)) {
        alertedSubjectIds.add(subject.id);
        const subjectEntriesCount = newEntries.filter(e => e.subjectId === subject.id).length;
        try {
          await handleAttendanceAlerts(
            subject,
            oldRecords,
            updatedRecords,
            settings,
            subjectEntriesCount > 1 ? undefined : entry.slot
          );
        } catch (err) {
          console.warn('Failed to handle batch attendance alerts:', err);
        }
      }
    }

    await syncNotificationsAndWidgets(allSubjects, settings, updatedRecords);
  },
  unmarkAttendance: async (id) => {
    const previousState = { records: get().records, lastAction: get().lastAction };
    let oldRecords: AttendanceRecord[] = [];
    let newRecords: AttendanceRecord[] = [];
    let record: AttendanceRecord | undefined;
    
    set((state) => {
      oldRecords = state.records;
      record = oldRecords.find(r => r.id === id);
      newRecords = oldRecords.filter((r) => r.id !== id);
      return { 
        records: newRecords,
        lastAction: record ? { type: 'single', record, previousRecord: record } : null,
        storageError: null,
      };
    });
    
    const ok = await persistRecords(
      newRecords,
      previousState,
      'Failed to remove attendance record from device storage.',
      set
    );
    if (!ok) return;

    const allSubjects = useSubjects.getState().subjects;
    const settings = useSettings.getState().settings;
    const targetRecord = record;
    if (targetRecord) {
      const subject = allSubjects.find(s => s.id === targetRecord.subjectId);
      if (subject) {
        try {
          await handleAttendanceAlerts(
            subject,
            oldRecords,
            newRecords,
            settings,
            targetRecord.slot
          );
        } catch (err) {
          console.warn('Failed to handle unmark alerts:', err);
        }
      }
    }
    await syncNotificationsAndWidgets(allSubjects, settings, newRecords);
  },
  unmarkMultipleAttendance: async (recordIds) => {
    if (recordIds.length === 0) return;
    const previousState = { records: get().records, lastAction: get().lastAction };
    let updatedRecords: AttendanceRecord[] = [];
    const idSet = new Set(recordIds);

    set((state) => {
      updatedRecords = state.records.filter(r => !idSet.has(r.id));
      return {
        records: updatedRecords,
        lastAction: null,
        storageError: null,
      };
    });

    const ok = await persistRecords(
      updatedRecords,
      previousState,
      'Failed to clear attendance records from device storage.',
      set
    );
    if (!ok) return;

    const allSubjects = useSubjects.getState().subjects;
    const settings = useSettings.getState().settings;
    await syncNotificationsAndWidgets(allSubjects, settings, updatedRecords);
  },
  undoLastAction: async () => {
    const { lastAction } = get();
    if (!lastAction) return;

    const previousState = { records: get().records, lastAction };
    const entries: ActionEntry[] =
      lastAction.type === 'batch'
        ? lastAction.entries
        : [{ record: lastAction.record, previousRecord: lastAction.previousRecord }];

    let oldRecords: AttendanceRecord[] = [];
    let newRecords: AttendanceRecord[] = [];

    set((state) => {
      oldRecords = state.records;
      newRecords = oldRecords.filter(
        (r) => !entries.some((entry) => matchesRecordTarget(r, entry.record))
      );
      for (const entry of entries) {
        if (entry.previousRecord) {
          newRecords.push(entry.previousRecord);
        }
      }
      return { records: newRecords, lastAction: null, storageError: null };
    });

    const ok = await persistRecords(
      newRecords,
      previousState,
      'Failed to undo attendance change in device storage.',
      set
    );
    if (!ok) return;

    const allSubjects = useSubjects.getState().subjects;
    const settings = useSettings.getState().settings;

    // Sync threshold alerts after undo (deduped per subject for batch undo)
    const alertedSubjects = new Set<string>();
    for (const entry of entries) {
      if (alertedSubjects.has(entry.record.subjectId)) continue;
      alertedSubjects.add(entry.record.subjectId);
      const subject = allSubjects.find((s) => s.id === entry.record.subjectId);
      if (subject) {
        try {
          await handleAttendanceAlerts(
            subject,
            oldRecords,
            newRecords,
            settings,
            lastAction.type === 'batch' ? undefined : entry.record.slot
          );
        } catch (err) {
          console.warn('Failed to handle undo alerts:', err);
        }
      }
    }

    await syncNotificationsAndWidgets(allSubjects, settings, newRecords);
  },
  clearLastAction: () => {
    set({ lastAction: null });
  },
  deleteRecordsForSubject: async (subjectId) => {
    const previousState = { records: get().records, lastAction: get().lastAction };
    set((state) => ({
      records: state.records.filter(r => r.subjectId !== subjectId),
      lastAction: null,
      storageError: null,
    }));
    const newRecords = get().records;
    return persistRecords(
      newRecords,
      previousState,
      'Failed to delete subject records from device storage.',
      set
    );
  },
  clearAllRecords: async () => {
    const previousState = { records: get().records, lastAction: get().lastAction };
    set({ records: [], lastAction: null, storageError: null });
    return persistRecords(
      [],
      previousState,
      'Failed to clear attendance records from device storage.',
      set
    );
  },
  loadRecords: async () => {
    const stored = await getFromStorage<AttendanceRecord[]>('attendance_records');
    if (stored) set({ records: stored });
  },
}));

