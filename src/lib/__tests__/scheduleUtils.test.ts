import { describe, expect, it } from 'vitest';
import {
  collapseConsecutiveLabSlots,
  formatSlotRange,
  normalizeLabSubjectsAndRecords,
} from '../scheduleUtils';
import type { AttendanceRecord, Subject } from '../types';

describe('scheduleUtils (2-hour lab handling)', () => {
  it('collapses adjacent same-day hourly slots on labs into a single 2h slot', () => {
    const { schedule, remappedSlots } = collapseConsecutiveLabSlots(
      [
        { day: 1, slot: '09:00', room: 'Lab-2' },
        { day: 1, slot: '10:00', room: 'Lab-2', faculty: 'Prof. Roy' },
        { day: 1, slot: '15:00' }, // Distinct afternoon lab session (6h later) -> preserved
      ],
      true
    );

    expect(schedule).toHaveLength(2);
    expect(schedule[0]).toEqual({
      day: 1,
      slot: '09:00',
      room: 'Lab-2',
      faculty: 'Prof. Roy',
    });
    expect(schedule[1]?.slot).toBe('15:00');
    expect(remappedSlots).toEqual([{ day: 1, fromSlot: '10:00', toSlot: '09:00' }]);
  });

  it('does not collapse consecutive slots for theory courses', () => {
    const { schedule } = collapseConsecutiveLabSlots(
      [
        { day: 2, slot: '11:00' },
        { day: 2, slot: '12:00' },
      ],
      false
    );
    expect(schedule).toHaveLength(2);
  });

  it('repairs saved lab subjects (including trailing-L sibling codes) and deduplicates double-marked records', () => {
    const subjects: Subject[] = [
      {
        id: 'sub-dbms',
        name: 'DBMS',
        credits: 3,
        threshold: 0.75,
        isLab: false,
        schedule: [{ day: 1, slot: '15:00' }],
      },
      {
        id: 'sub-dbmsl',
        name: 'DBMSL',
        credits: 1,
        threshold: 0.75,
        isLab: false, // Even if scanner missed isLab on short code ending in L
        schedule: [
          { day: 1, slot: '09:00' },
          { day: 1, slot: '10:00' },
        ],
      },
    ];

    // 2026-12-07 is a Monday (day = 1)
    const records: AttendanceRecord[] = [
      { id: 'r1', subjectId: 'sub-dbmsl', date: '2026-12-07', slot: '09:00', status: 'present' },
      { id: 'r2', subjectId: 'sub-dbmsl', date: '2026-12-07', slot: '10:00', status: 'present' },
    ];

    const normalized = normalizeLabSubjectsAndRecords(subjects, records);
    expect(normalized.changedSubjects).toBe(true);
    expect(normalized.changedRecords).toBe(true);

    const dbmsLab = normalized.subjects.find((s) => s.id === 'sub-dbmsl');
    expect(dbmsLab?.isLab).toBe(true);
    expect(dbmsLab?.schedule).toEqual([{ day: 1, slot: '09:00' }]);

    expect(normalized.records).toHaveLength(1);
    expect(normalized.records[0]?.slot).toBe('09:00');
  });

  it('formats 2-hour lab ranges and 1-hour theory ranges cleanly', () => {
    expect(formatSlotRange('09:00', true)).toBe('09:00 – 11:00');
    expect(formatSlotRange('14:00', false)).toBe('14:00 – 15:00');
  });
});
