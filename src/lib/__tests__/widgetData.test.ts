import { describe, expect, it, vi, beforeEach } from 'vitest';
import type { AppSettings, AttendanceRecord, Subject } from '../types';

const mockSaveToStorage = vi.fn().mockResolvedValue(undefined);
const mockRefreshNativeWidgets = vi.fn().mockResolvedValue(undefined);

vi.mock('../storage', () => ({
  saveToStorage: (...args: unknown[]) => mockSaveToStorage(...args),
}));

vi.mock('../nativeWidgetBridge', () => ({
  refreshNativeWidgets: () => mockRefreshNativeWidgets(),
}));

import { syncWidgetData } from '../widgetData';

describe('widgetData', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('persists widget snapshot and triggers native widget refresh', async () => {
    const todayDay = new Date().getDay();
    const subjects: Subject[] = [
      {
        id: 'sub-1',
        name: 'Computer Networks',
        credits: 3,
        threshold: 0.75,
        isLab: false,
        room: 'C-204',
        schedule: [{ day: todayDay, slot: '09:00' }],
        attendedSoFar: 18,
        missedSoFar: 2,
      },
    ];
    const records: AttendanceRecord[] = [];

    const settings: AppSettings = {
      semesterEndDate: '2099-12-31',
      globalThreshold: 0.75,
      warningBuffer: 0.05,
      notificationsEnabled: true,
      reminderMinutesBefore: 10,
      holidayMode: false,
      hapticsEnabled: true,
      theme: 'system',
    };

    const snapshot = await syncWidgetData(subjects, records, settings);

    expect(snapshot.overallPercentage).toBe(90);
    expect(snapshot.isSafe).toBe(true);
    expect(snapshot.statusColorHex).toBe('#22c55e');
    expect(snapshot.todayClasses).toHaveLength(1);
    expect(snapshot.todayClasses[0]?.subjectName).toBe('Computer Networks');
    expect(mockSaveToStorage).toHaveBeenCalledWith(
      'bunkcalc_widget_data',
      expect.objectContaining({
        overallPercentage: 90,
        isSafe: true,
      })
    );
    expect(mockRefreshNativeWidgets).toHaveBeenCalledTimes(1);
  });

  it('applies legacy unslotted records only to the first slot on multi-slot days', async () => {
    const todayDay = new Date().getDay();
    const todayDate = new Date();
    const todayStr = `${todayDate.getFullYear()}-${String(todayDate.getMonth() + 1).padStart(2, '0')}-${String(todayDate.getDate()).padStart(2, '0')}`;
    const subjects: Subject[] = [
      {
        id: 'sub-multi',
        name: 'Operating Systems',
        credits: 4,
        threshold: 0.75,
        isLab: false,
        schedule: [
          { day: todayDay, slot: '09:00' },
          { day: todayDay, slot: '14:00' },
        ],
      },
    ];
    const records: AttendanceRecord[] = [
      { id: 'legacy-1', subjectId: 'sub-multi', date: todayStr, status: 'present' },
    ];
    const settings: AppSettings = {
      semesterEndDate: '2099-12-31',
      globalThreshold: 0.75,
      warningBuffer: 0.05,
      notificationsEnabled: false,
      reminderMinutesBefore: 10,
      holidayMode: false,
      hapticsEnabled: true,
      theme: 'dark',
    };

    const snapshot = await syncWidgetData(subjects, records, settings);
    expect(snapshot.todayClasses).toHaveLength(2);
    expect(snapshot.todayClasses[0].status).toBe('present');
    expect(snapshot.todayClasses[1].status).not.toBe('present');
  });
});
