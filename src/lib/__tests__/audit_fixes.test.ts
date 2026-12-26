import { describe, it, expect } from 'vitest';
import { getReminderId } from '../notifications';
import { validateImportPayload } from '../validation';

describe('Audit Fixes Verification', () => {
  describe('Notification ID Generation & Collision Prevention', () => {
    it('generates unique 32-bit positive integer IDs across 7 days, multiple subjects, and slots', () => {
      const NOTIF_ID_DAILY_BASE = 1000000;
      const NOTIF_ID_POST_CLASS_BASE = 2000000;

      const ids = new Set<number>();
      const subjectIds = ['sub-cs101', 'sub-math201', 'sub-phy102', 'sub-chem103', 'sub-lab301'];

      for (let dayOffset = 0; dayOffset < 7; dayOffset++) {
        for (const subId of subjectIds) {
          for (let slotIdx = 0; slotIdx < 5; slotIdx++) {
            const preId = getReminderId(NOTIF_ID_DAILY_BASE, dayOffset, subId, slotIdx);
            const postId = getReminderId(NOTIF_ID_POST_CLASS_BASE, dayOffset, subId, slotIdx);

            expect(preId).toBeGreaterThanOrEqual(1000000);
            expect(preId).toBeLessThan(2000000);
            expect(postId).toBeGreaterThanOrEqual(2000000);
            expect(postId).toBeLessThan(3000000);

            expect(ids.has(preId)).toBe(false);
            ids.add(preId);

            expect(ids.has(postId)).toBe(false);
            ids.add(postId);
          }
        }
      }

      // 7 days * 5 subjects * 5 slots * 2 notification types = 350 unique IDs
      expect(ids.size).toBe(7 * 5 * 5 * 2);
    });
  });

  describe('Settings Backup Import & Sanitization Completeness', () => {
    it('preserves modern security and notification preferences during backup validation', () => {
      const backupJson = {
        version: 1,
        exportedAt: '2026-10-02T12:00:00.000Z',
        subjects: [
          {
            id: 'sub-1',
            name: 'Computer Networks',
            credits: 3,
            threshold: 0.8,
            schedule: [{ day: 1, slot: '10:00' }],
            isLab: false,
            attendedSoFar: 10,
            missedSoFar: 2,
          }
        ],
        attendance: [
          {
            id: 'rec-1',
            subjectId: 'sub-1',
            date: '2026-10-01',
            status: 'present',
          }
        ],
        settings: {
          semesterEndDate: '2026-12-15',
          globalThreshold: 0.75,
          warningBuffer: 0.05,
          targetThreshold: 0.85,
          appLockEnabled: true,
          appLockPin: 'a665a45920422f9d417e4867efdc4fb8a04a1f3fff1fa07e998e86f7f7a27ae3', // sha256 of 1234
          biometricsEnabled: true,
          notificationsEnabled: true,
          preClassReminder: true,
          postClassReminder: true,
          sundaySummaryNotification: true,
          dailyScheduleDigest: true,
          dailyDigestTime: '08:00',
          reminderMinutesBefore: 15,
          holidayMode: false,
          hapticsEnabled: true,
          theme: 'dracula',
          themeAccent: 'purple',
          toneMode: 'meme',
        }
      };

      const result = validateImportPayload(backupJson);
      expect(result.valid).toBe(true);
      expect(result.data).toBeDefined();

      const validatedSettings = result.data!.settings!;
      expect(validatedSettings.targetThreshold).toBe(0.85);
      expect(validatedSettings.appLockEnabled).toBe(true);
      expect(validatedSettings.appLockPin).toBe('a665a45920422f9d417e4867efdc4fb8a04a1f3fff1fa07e998e86f7f7a27ae3');
      expect(validatedSettings.biometricsEnabled).toBe(true);
      expect(validatedSettings.dailyScheduleDigest).toBe(true);
      expect(validatedSettings.dailyDigestTime).toBe('08:00');
      expect(validatedSettings.theme).toBe('dark');
      expect(validatedSettings.themeAccent).toBe('purple');
      expect(validatedSettings.toneMode).toBe('meme');
    });

    it('accepts imported credits up to 10 and rejects values above 10 or names over 40 chars', () => {
      const makePayload = (name: string, credits: number) => ({
        subjects: [
          {
            id: 'sub-1',
            name,
            credits,
            threshold: 0.75,
            schedule: [{ day: 1, slot: '09:00' }],
          },
        ],
        attendance: [],
      });

      expect(validateImportPayload(makePayload('Capstone Project', 8)).valid).toBe(true);
      expect(validateImportPayload(makePayload('Capstone Project', 11)).valid).toBe(false);
      expect(validateImportPayload(makePayload('A'.repeat(41), 3)).valid).toBe(false);
    });

    it('preserves valid semesterStartDate and ignores invalid ones', () => {
      const makeSettingsPayload = (semesterStartDate: string) => ({
        subjects: [],
        attendance: [],
        settings: {
          semesterStartDate,
          semesterEndDate: '2026-12-15',
          globalThreshold: 0.75,
          warningBuffer: 0.05,
          notificationsEnabled: true,
          reminderMinutesBefore: 15,
          holidayMode: false,
          hapticsEnabled: true,
          theme: 'dark',
        },
      });

      expect(validateImportPayload(makeSettingsPayload('2026-08-01')).data?.settings?.semesterStartDate).toBe('2026-08-01');
      expect(validateImportPayload(makeSettingsPayload('2026-02-31')).data?.settings?.semesterStartDate).toBeUndefined();
    });

    it('rejects non-existent calendar dates like Feb 31 in attendance records and settings', () => {
      const invalidAttendancePayload = {
        subjects: [],
        attendance: [
          {
            id: 'rec-bad',
            subjectId: 'sub-1',
            date: '2026-02-31',
            status: 'present',
          },
        ],
      };
      expect(validateImportPayload(invalidAttendancePayload).valid).toBe(false);

      const invalidEndDatePayload = {
        subjects: [],
        attendance: [],
        settings: {
          semesterEndDate: '2026-04-31',
          globalThreshold: 0.75,
          warningBuffer: 0.05,
          notificationsEnabled: true,
          reminderMinutesBefore: 15,
          holidayMode: false,
          hapticsEnabled: true,
          theme: 'light',
        },
      };
      expect(validateImportPayload(invalidEndDatePayload).valid).toBe(false);

      const badHolidayPayload = {
        subjects: [],
        attendance: [],
        settings: {
          semesterEndDate: '2026-12-15',
          globalThreshold: 0.75,
          warningBuffer: 0.05,
          notificationsEnabled: true,
          reminderMinutesBefore: 15,
          holidayMode: false,
          hapticsEnabled: true,
          theme: 'light',
          holidays: [
            { id: 'h-bad-date', name: 'Bad Date', startDate: '2026-02-30', endDate: '2026-03-01' },
            { id: 'h-inverted', name: 'Inverted', startDate: '2026-05-10', endDate: '2026-05-01' },
            { id: 'h-ok', name: 'Valid Break', startDate: '2026-05-01', endDate: '2026-05-03' },
          ],
        },
      };
      const res = validateImportPayload(badHolidayPayload);
      expect(res.valid).toBe(true);
      expect(res.data?.settings?.holidays).toHaveLength(1);
      expect(res.data?.settings?.holidays?.[0].id).toBe('h-ok');
    });
  });
});
