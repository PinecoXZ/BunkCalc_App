import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Subject } from '../../lib/types';

const mocks = vi.hoisted(() => ({
  saveToStorage: vi.fn(),
  getFromStorage: vi.fn(),
  cancelSubjectNotifications: vi.fn(),
  cancelAllNotifications: vi.fn(),
  syncNotificationsAndWidgets: vi.fn(),
  clearAllRecords: vi.fn(),
  deleteRecordsForSubject: vi.fn(),
  records: [
    { id: 'r-1', subjectId: 'existing-1', date: '2026-10-01', status: 'present' as const },
  ],
  settings: {
    globalThreshold: 0.75,
    warningBuffer: 0.05,
    semesterEndDate: '2026-12-31',
    holidays: [],
    notificationsEnabled: true,
    reminderMinutesBefore: 15 as const,
    theme: 'light' as const,
    holidayMode: false,
    hapticsEnabled: true,
    toneMode: 'standard' as const,
  },
}));

vi.mock('../../lib/storage', () => ({
  saveToStorage: mocks.saveToStorage,
  getFromStorage: mocks.getFromStorage,
}));

vi.mock('../../lib/notifications', () => ({
  cancelSubjectNotifications: mocks.cancelSubjectNotifications,
  cancelAllNotifications: mocks.cancelAllNotifications,
}));

vi.mock('../syncHelpers', () => ({
  syncNotificationsAndWidgets: mocks.syncNotificationsAndWidgets,
}));

vi.mock('../useAttendance', () => ({
  useAttendance: {
    getState: () => ({
      records: mocks.records,
      clearAllRecords: mocks.clearAllRecords,
      deleteRecordsForSubject: mocks.deleteRecordsForSubject,
    }),
  },
}));

vi.mock('../useSettings', () => ({
  useSettings: {
    getState: () => ({ settings: mocks.settings }),
  },
}));

import { useSubjects } from '../useSubjects';

const baseSubject: Subject = {
  id: 'existing-1',
  name: 'Data Structures',
  code: 'CS301',
  credits: 4,
  threshold: 0.75,
  isLab: false,
  room: 'R-201',
  faculty: 'Prof. Roy',
  attendedSoFar: 8,
  missedSoFar: 2,
  schedule: [{ day: 1, slot: '09:00', room: 'R-201', faculty: 'Prof. Roy' }],
};

describe('useSubjects', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.saveToStorage.mockResolvedValue(undefined);
    mocks.cancelAllNotifications.mockResolvedValue(undefined);
    mocks.clearAllRecords.mockResolvedValue(true);
    mocks.syncNotificationsAndWidgets.mockResolvedValue(undefined);
    useSubjects.setState({ subjects: [baseSubject], storageError: null });
  });

  it('mergeImportedSubjects appends unique slots into matching subjects while preserving id and history', async () => {
    const incoming: Subject[] = [
      {
        id: 'imported-dup-id',
        name: 'data structures', // case-insensitive match
        credits: 3,
        threshold: 0.75,
        isLab: false,
        schedule: [
          { day: 1, slot: '09:00' }, // duplicate slot -> ignored
          { day: 3, slot: '11:00', room: 'R-304' }, // new slot -> appended
        ],
      },
      {
        id: 'imported-new',
        name: 'Operating Systems',
        credits: 3,
        threshold: 0.75,
        isLab: false,
        schedule: [{ day: 2, slot: '10:00' }],
      },
    ];

    const res = await useSubjects.getState().mergeImportedSubjects(incoming);
    expect(res).toEqual({ ok: true, added: 1, merged: 1 });

    const stored = useSubjects.getState().subjects;
    expect(stored).toHaveLength(2);
    expect(stored[0].id).toBe('existing-1');
    expect(stored[0].attendedSoFar).toBe(8);
    expect(stored[0].missedSoFar).toBe(2);
    expect(stored[0].schedule).toHaveLength(2);
    expect(stored[0].schedule.map((s) => `${s.day}-${s.slot}`)).toEqual(['1-09:00', '3-11:00']);
    expect(stored[1].name).toBe('Operating Systems');
  });

  it('mergeImportedSubjects rolls back subjects and reports ok: false on storage failure', async () => {
    mocks.saveToStorage.mockRejectedValueOnce(new Error('Quota exceeded'));

    const res = await useSubjects.getState().mergeImportedSubjects([
      {
        id: 'new-1',
        name: 'DBMS',
        credits: 3,
        threshold: 0.75,
        schedule: [{ day: 4, slot: '10:00' }],
      },
    ]);

    expect(res.ok).toBe(false);
    expect(useSubjects.getState().subjects).toHaveLength(1);
    expect(useSubjects.getState().storageError).toBeTruthy();
  });

  it('replaceAllSubjectsWithReset replaces subjects, clears attendance logs, cancels notifications, and rolls back if clearAllRecords fails', async () => {
    const replacement: Subject[] = [
      {
        id: 'fresh-1',
        name: 'Machine Learning',
        credits: 4,
        threshold: 0.75,
        schedule: [{ day: 1, slot: '09:00' }],
      },
    ];

    // Failure case: clearAllRecords fails -> rollback subjects
    mocks.clearAllRecords.mockResolvedValueOnce(false);
    const failOk = await useSubjects.getState().replaceAllSubjectsWithReset(replacement);
    expect(failOk).toBe(false);
    expect(useSubjects.getState().subjects).toEqual([baseSubject]);
    expect(mocks.saveToStorage).toHaveBeenCalledWith('subjects', [baseSubject]);

    // Success case
    mocks.clearAllRecords.mockResolvedValueOnce(true);
    const ok = await useSubjects.getState().replaceAllSubjectsWithReset(replacement);
    expect(ok).toBe(true);
    expect(useSubjects.getState().subjects).toEqual(replacement);
    expect(mocks.clearAllRecords).toHaveBeenCalled();
    expect(mocks.cancelAllNotifications).toHaveBeenCalled();
    expect(mocks.syncNotificationsAndWidgets).toHaveBeenCalled();
  });

  it('deleteSubject rolls back subject when deleteRecordsForSubject fails', async () => {
    mocks.deleteRecordsForSubject.mockResolvedValueOnce(false);

    await useSubjects.getState().deleteSubject('existing-1');

    expect(useSubjects.getState().subjects).toEqual([baseSubject]);
    expect(useSubjects.getState().storageError).toContain('attendance records');
    expect(mocks.cancelSubjectNotifications).not.toHaveBeenCalled();
  });
});
