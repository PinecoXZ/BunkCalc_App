import { describe, expect, it, vi, beforeEach } from 'vitest';
import {
  extractHolidaysWithAi,
  parseHolidaysFromCalendarText,
  sanitizeScannedHolidays,
} from '../holidayScanner';

const mockRequestAi = vi.fn();

vi.mock('../aiTimetable', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../aiTimetable')>();
  return {
    ...actual,
    requestAiStructuredJson: (...args: unknown[]) => mockRequestAi(...args),
  };
});

describe('holidayScanner', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('parses offline single dates, multi-day ranges, semester end date, and skips commencement lines', () => {
    const text = [
      'ACADEMIC CALENDAR 2026-27',
      '15 Jul 2026 Commencement of Classes',
      '15 Aug 2026 Independence Day',
      '14 - 19 Sep 2026 Mid-Semester Examination',
      '12 Oct - 20 Oct 2026 Durga Puja Vacation',
      '26 Jan Republic Day',
      '30 Nov 2026 Last Instructional Day',
    ].join('\n');

    const result = parseHolidaysFromCalendarText(text, {
      existingHolidays: [
        {
          id: 'existing-1',
          name: 'Independence Day',
          startDate: '2026-08-15',
          endDate: '2026-08-15',
        },
      ],
    });

    expect(result.sourceEngine).toBe('offline-ocr');
    expect(result.detectedSemesterEndDate).toBe('2026-11-30');

    const names = result.holidays.map((h) => h.name);
    expect(names).not.toContain('Commencement of Classes');
    expect(names).toEqual([
      'Independence Day',
      'Mid-Semester Examination',
      'Durga Puja Vacation',
      'Republic Day',
    ]);

    const indep = result.holidays.find((h) => h.name === 'Independence Day');
    expect(indep?.alreadyExists).toBe(true);
    expect(indep?.selected).toBe(false);

    const midSem = result.holidays.find((h) => h.name === 'Mid-Semester Examination');
    expect(midSem?.startDate).toBe('2026-09-14');
    expect(midSem?.endDate).toBe('2026-09-19');
    expect(midSem?.category).toBe('exam');
    expect(midSem?.selected).toBe(true);

    const puja = result.holidays.find((h) => h.name === 'Durga Puja Vacation');
    expect(puja?.startDate).toBe('2026-10-12');
    expect(puja?.endDate).toBe('2026-10-20');

    const republic = result.holidays.find((h) => h.name === 'Republic Day');
    expect(republic?.startDate).toBe('2027-01-26');
  });

  it('normalizes AI response dates, swaps reversed ranges, and filters invalid calendar dates', () => {
    const sanitized = sanitizeScannedHolidays(
      {
        semesterEndDate: '2026-12-05',
        holidays: [
          {
            name: 'Diwali Vacation',
            startDate: '2026-11-12',
            endDate: '2026-11-08',
            category: 'holiday',
          },
          {
            name: 'Invalid Leap Day',
            startDate: '2026-02-30',
            endDate: '2026-02-30',
          },
        ],
      },
      { sourceEngine: 'ai-vision' }
    );

    expect(sanitized.detectedSemesterEndDate).toBe('2026-12-05');
    expect(sanitized.holidays).toHaveLength(1);
    expect(sanitized.holidays[0]?.startDate).toBe('2026-11-08');
    expect(sanitized.holidays[0]?.endDate).toBe('2026-11-12');
  });

  it('extracts holiday calendar via AI structured JSON helper', async () => {
    mockRequestAi.mockResolvedValue({
      semesterEndDate: '2026-12-18',
      holidays: [
        {
          name: 'End-Semester Examination',
          startDate: '2026-12-01',
          endDate: '2026-12-15',
          category: 'exam',
        },
      ],
    });

    const res = await extractHolidaysWithAi(
      [{ mimeType: 'image/jpeg', base64Data: 'ZmFrZQ==' }],
      { yearHint: 2026 }
    );

    expect(mockRequestAi).toHaveBeenCalledTimes(1);
    expect(res.sourceEngine).toBe('ai-vision');
    expect(res.detectedSemesterEndDate).toBe('2026-12-18');
    expect(res.holidays).toHaveLength(1);
    expect(res.holidays[0]?.category).toBe('exam');
  });
});
