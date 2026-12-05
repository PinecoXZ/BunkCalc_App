import { describe, it, expect } from 'vitest';
import {
  normalizeSlotTime,
  parseWeekdayToken,
  parseTimetableFromBoxes,
  sanitizeExtractedResult,
} from '../timetableParser';
import type { ExtractedTimetableResult, TextBoxItem } from '../timetableTypes';

const box = (text: string, x: number, y: number, page = 1): TextBoxItem => ({
  text,
  x,
  y,
  width: Math.max(20, text.length * 6),
  height: 12,
  page,
});

describe('timetableParser', () => {
  describe('normalizeSlotTime', () => {
    it('normalizes 12h, 24h, dotted, and range formats to HH:MM', () => {
      expect(normalizeSlotTime('9:00 AM')).toBe('09:00');
      expect(normalizeSlotTime('2:30 PM')).toBe('14:30');
      expect(normalizeSlotTime('12:00 PM')).toBe('12:00');
      expect(normalizeSlotTime('12:15 AM')).toBe('00:15');
      expect(normalizeSlotTime('09.15')).toBe('09:15');
      expect(normalizeSlotTime('14:00-15:00')).toBe('14:00');
      expect(normalizeSlotTime('08:30 to 09:25')).toBe('08:30');
      expect(normalizeSlotTime('invalid')).toBeNull();
    });
  });

  describe('parseWeekdayToken', () => {
    it('maps short and full weekday names to JS 0..6 index', () => {
      expect(parseWeekdayToken('Mon')).toBe(1);
      expect(parseWeekdayToken('MONDAY')).toBe(1);
      expect(parseWeekdayToken('Tues')).toBe(2);
      expect(parseWeekdayToken('Wednesday')).toBe(3);
      expect(parseWeekdayToken('Thu')).toBe(4);
      expect(parseWeekdayToken('Fri')).toBe(5);
      expect(parseWeekdayToken('Saturday')).toBe(6);
      expect(parseWeekdayToken('Sun')).toBe(0);
      expect(parseWeekdayToken('Lunch')).toBeNull();
    });
  });

  describe('parseTimetableFromBoxes', () => {
    it('parses Rows=Days / Columns=Time grids, detects Lab/Room/Faculty, skips noise, and merges slots', () => {
      const boxes: TextBoxItem[] = [
        // Time column headers at y=40
        box('09:00-10:00', 120, 40),
        box('10:00-11:00', 260, 40),
        box('11:00-12:00', 400, 40),
        box('12:00-01:00', 540, 40),
        // Monday row at y=80
        box('MON', 20, 80),
        box('Data Structures (R-304) Prof. Sharma', 120, 80),
        box('DBMS', 260, 80),
        box('LUNCH BREAK', 400, 80),
        box('OS Lab LH-2', 540, 80),
        // Wednesday row at y=120
        box('Wednesday', 20, 120),
        box('Data Structures', 120, 120),
        box('FREE', 260, 120),
      ];

      const res = parseTimetableFromBoxes(boxes, { sourceEngine: 'offline-pdf' });

      expect(res.sourceEngine).toBe('offline-pdf');
      expect(res.sections).toHaveLength(1);
      const subjects = res.sections[0].subjects;
      const names = subjects.map((s) => s.name);
      expect(names).not.toContain('LUNCH BREAK');
      expect(names).not.toContain('FREE');

      const ds = subjects.find((s) => s.name === 'Data Structures');
      expect(ds).toBeDefined();
      expect(ds!.isLab).toBe(false);
      expect(ds!.room).toBe('R-304');
      expect(ds!.faculty).toBe('Prof. Sharma');
      expect(ds!.schedule).toEqual([
        { day: 1, slot: '09:00', room: 'R-304', faculty: 'Prof. Sharma' },
        { day: 3, slot: '09:00', room: undefined, faculty: undefined },
      ]);

      const osLab = subjects.find((s) => s.name === 'OS Lab');
      expect(osLab).toBeDefined();
      expect(osLab!.isLab).toBe(true);
      expect(osLab!.room).toBe('LH-2');
      expect(osLab!.schedule).toEqual([
        { day: 1, slot: '12:00', room: 'LH-2', faculty: undefined },
      ]);
    });

    it('parses Columns=Days / Rows=Time orientation', () => {
      const boxes: TextBoxItem[] = [
        // Day column headers at y=30
        box('Monday', 140, 30),
        box('Tuesday', 280, 30),
        box('Thursday', 420, 30),
        // 9:00 AM row at y=80
        box('9:00 AM', 20, 80),
        box('Algorithms', 140, 80),
        box('Networks', 420, 80),
        // 2:00 PM row at y=120
        box('2:00 PM', 20, 120),
        box('Algorithms', 280, 120),
      ];

      const res = parseTimetableFromBoxes(boxes);
      const algo = res.sections[0].subjects.find((s) => s.name === 'Algorithms');
      expect(algo).toBeDefined();
      expect(algo!.schedule.map((s) => ({ day: s.day, slot: s.slot }))).toEqual([
        { day: 1, slot: '09:00' },
        { day: 2, slot: '14:00' },
      ]);
    });

    it('detects multiple sections across pages and filters case-insensitively with safe fallback', () => {
      const boxes: TextBoxItem[] = [
        // Page 1: CSE-1
        box('Section: CSE-1', 20, 15, 1),
        box('09:00', 140, 45, 1),
        box('MON', 20, 85, 1),
        box('Compiler Design', 140, 85, 1),
        // Page 2: CSE-2
        box('Section: CSE-2', 20, 15, 2),
        box('10:00', 140, 45, 2),
        box('TUE', 20, 85, 2),
        box('Machine Learning', 140, 85, 2),
      ];

      const matched = parseTimetableFromBoxes(boxes, { sectionHint: 'cse-2' });
      expect(matched.rawSectionHintMatched).toBe(true);
      expect(matched.sections).toHaveLength(1);
      expect(matched.sections[0].sectionName).toBe('CSE-2');
      expect(matched.sections[0].subjects[0].name).toBe('Machine Learning');

      const fallback = parseTimetableFromBoxes(boxes, { sectionHint: 'ECE-99' });
      expect(fallback.rawSectionHintMatched).toBe(false);
      expect(fallback.sections).toHaveLength(2);
      expect(fallback.warnings.length).toBeGreaterThan(0);
    });
  });

  describe('sanitizeExtractedResult', () => {
    it('sanitizes names, drops invalid times/days, and deduplicates identical slots', () => {
      const raw: ExtractedTimetableResult = {
        sourceEngine: 'ai-vision',
        rawSectionHintMatched: true,
        warnings: [],
        sections: [
          {
            sectionName: 'CSE-1',
            subjects: [
              {
                id: 's1',
                name: '  Operating   Systems <script> ',
                credits: 4,
                isLab: false,
                schedule: [
                  { day: 1, slot: '9:00 AM' },
                  { day: 1, slot: '09:00' },
                  { day: 9, slot: '10:00' },
                  { day: 2, slot: '99:99' },
                ],
                selected: true,
              },
            ],
          },
        ],
      };

      const clean = sanitizeExtractedResult(raw);
      expect(clean.sections[0].subjects[0].name).toBe('Operating Systems');
      expect(clean.sections[0].subjects[0].schedule).toEqual([{ day: 1, slot: '09:00' }]);
    });
  });
});
