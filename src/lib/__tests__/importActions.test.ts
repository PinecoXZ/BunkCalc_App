import { describe, it, expect, vi } from 'vitest';
import {
  deduplicateHolidays,
  executeTimetableImport,
  mergeSubjectLists,
} from '../importActions';
import type { Holiday, Subject } from '../types';

const mkSubject = (overrides: Partial<Subject> & { id: string; name: string }): Subject => ({
  credits: 3,
  threshold: 75,
  isLab: false,
  schedule: [],
  attendedSoFar: 0,
  missedSoFar: 0,
  ...overrides,
});

describe('importActions', () => {
  it('deduplicateHolidays removes duplicates against existing and within incoming', () => {
    const existing: Holiday[] = [
      { id: '1', name: 'Independence Day', startDate: '2026-08-15', endDate: '2026-08-15' },
    ];
    const incoming: Holiday[] = [
      { id: '2', name: ' independence day ', startDate: '2026-08-15', endDate: '2026-08-15' },
      { id: '3', name: 'Diwali Break', startDate: '2026-11-08', endDate: '2026-11-12' },
      { id: '4', name: 'diwali break', startDate: '2026-11-08', endDate: '2026-11-12' },
    ];

    const result = deduplicateHolidays(incoming, existing);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('3');
  });

  it('mergeSubjectLists merges slots, matches codes, and normalizes labs', () => {
    const existing: Subject[] = [
      mkSubject({
        id: 's1',
        name: 'Operating Systems',
        code: 'CS301',
        schedule: [{ day: 1, slot: '09:00' }],
      }),
    ];
    const incoming: Subject[] = [
      mkSubject({
        id: 'new1',
        name: 'Operating Systems',
        schedule: [
          { day: 1, slot: '09:00' },
          { day: 3, slot: '11:00' },
        ],
        room: 'A-204',
      }),
      mkSubject({
        id: 'new2',
        name: 'OS Lab',
        isLab: true,
        schedule: [
          { day: 4, slot: '14:00' },
          { day: 4, slot: '15:00' },
        ],
      }),
    ];

    const res = mergeSubjectLists(existing, incoming);
    expect(res.added).toBe(1);
    expect(res.merged).toBe(1);
    expect(res.subjects).toHaveLength(2);
    expect(res.subjects[0].schedule).toHaveLength(2);
    expect(res.subjects[0].room).toBe('A-204');
    expect(res.subjects[1].schedule).toEqual([{ day: 4, slot: '14:00' }]);
  });

  it('mergeSubjectLists keeps theory and lab separate even with same code and preserves slot metadata', () => {
    const existing: Subject[] = [
      mkSubject({
        id: 't1',
        name: 'DBMS',
        code: 'CS302',
        isLab: false,
        schedule: [{ day: 1, slot: '09:00', room: 'R-101' }],
      }),
    ];
    const incoming: Subject[] = [
      mkSubject({
        id: 't2',
        name: 'DBMS',
        code: 'CS302',
        isLab: false,
        schedule: [{ day: 3, slot: '10:00', room: 'R-202', faculty: 'Dr. Rao' }],
      }),
      mkSubject({
        id: 'l1',
        name: 'DBMS',
        code: 'CS302',
        isLab: true,
        schedule: [{ day: 5, slot: '14:00', room: 'Lab-2' }],
      }),
    ];

    const res = mergeSubjectLists(existing, incoming);
    expect(res.subjects).toHaveLength(2);
    expect(res.added).toBe(1);
    expect(res.merged).toBe(1);
    expect(res.subjects[0].isLab).toBe(false);
    expect(res.subjects[0].schedule[1]).toEqual({
      day: 3,
      slot: '10:00',
      room: 'R-202',
      faculty: 'Dr. Rao',
    });
    expect(res.subjects[1].isLab).toBe(true);
  });

  it('executeTimetableImport handles replace and merge strategies uniformly', async () => {
    const replaceAllSubjectsWithReset = vi.fn().mockResolvedValue(true);
    const mergeImportedSubjects = vi.fn().mockResolvedValue({ ok: true, added: 2, merged: 1 });
    const actions = {
      replaceAllSubjectsWithReset,
      mergeImportedSubjects,
      getStorageError: () => null,
    };
    const sample = [mkSubject({ id: 'a', name: 'Maths' })];

    const replaceNotice = await executeTimetableImport(sample, 'replace', actions);
    expect(replaceNotice.title).toBe('Timetable Replaced');
    expect(replaceAllSubjectsWithReset).toHaveBeenCalledWith(sample);

    const mergeNotice = await executeTimetableImport(sample, 'merge', actions);
    expect(mergeNotice.title).toBe('Timetable Imported');
    expect(mergeNotice.message).toContain('2 new subject(s)');
    expect(mergeImportedSubjects).toHaveBeenCalledWith(sample);
  });
});
