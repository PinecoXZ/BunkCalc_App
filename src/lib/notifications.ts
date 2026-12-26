import { LocalNotifications, type LocalNotificationSchema } from '@capacitor/local-notifications';
import type { Subject, AttendanceRecord, AppSettings } from './types';
import { calculateSubjectStats } from './calculations';
import { hasNotificationPermission } from './permissions';
import { isSemesterEnded, toISODateStr } from './dateUtils';

// Unique IDs for different notification types (spaced by 1,000,000 to prevent 7-day offset collisions)
const NOTIF_ID_DAILY_BASE = 1000000;
const NOTIF_ID_POST_CLASS_BASE = 2000000;
const NOTIF_ID_THRESHOLD_BASE = 3000000;
const NOTIF_ID_STATUS_BASE = 4000000;
const NOTIF_ID_SUNDAY_SUMMARY = 5000000;
const NOTIF_ID_DAILY_DIGEST = 6000000;

const getSubjectHash = (id: string) => {
  return Math.abs(id.split('').reduce((a, b) => { 
    a = ((a << 5) - a) + b.charCodeAt(0); 
    return a & a; 
  }, 0)) % 10000;
};

// Generate deterministic collision-free 32-bit positive integer IDs
export const getReminderId = (base: number, dayOffset: number, subjectId: string, slotIndex: number) => {
  const subHash = getSubjectHash(subjectId);
  return base + (dayOffset * 100000) + (subHash * 10) + (slotIndex % 10);
};

/**
 * Register action buttons for interactive notification prompts (Present, Absent, Cancelled)
 */
export const initNotificationActionTypes = async () => {
  try {
    await LocalNotifications.registerActionTypes({
      types: [
        {
          id: 'ATTENDANCE_PROMPT',
          actions: [
            {
              id: 'mark_present',
              title: 'Mark Present',
            },
            {
              id: 'mark_absent',
              title: 'Mark Absent',
            },
            {
              id: 'mark_cancelled',
              title: 'Cancelled Class',
            },
          ],
        },
      ],
    });
  } catch (err) {
    console.warn('Failed to register notification action types:', err);
  }
};

/**
 * 1. Upcoming Classes Reminders & Post-Class Marking Reminders
 * Schedules individual notifications for each class.
 * - If attendance is already marked for that day -> SKIP (do not send any reminder)
 * - Pre-class reminder -> sent X mins before class start
 * - Post-class prompt -> sent 10 mins AFTER class end (accounts for 1 hr theory / 2 hr lab duration)
 */
export const scheduleDailyClassReminders = async (
  subjects: Subject[],
  settings: AppSettings,
  records: AttendanceRecord[] = []
) => {
  // Always clear ALL previous pending daily and post-class reminders (including legacy IDs) to prevent duplicate notifications
  try {
    const pending = await LocalNotifications.getPending();
    const dailyIds = pending.notifications
      .filter(n => n.id < NOTIF_ID_THRESHOLD_BASE)
      .map(n => ({ id: n.id }));
    
    if (dailyIds.length > 0) {
      await LocalNotifications.cancel({ notifications: dailyIds });
    }
  } catch (err) {
    console.warn('Failed to clear pending notifications:', err);
  }

  const now = new Date();
  const todayStr = toISODateStr(now);

  if (!settings.notificationsEnabled || settings.holidayMode || isSemesterEnded(settings.semesterEndDate, todayStr)) {
    await cancelSundaySummary();
    await scheduleDailyScheduleDigest(subjects, settings, records);
    return;
  }

  const hasPerm = await hasNotificationPermission();
  if (!hasPerm) {
    return;
  }

  const notifications: LocalNotificationSchema[] = [];

  // Schedule reminders for the next 7 days (including today and the next 6 days)
  for (let dayOffset = 0; dayOffset < 7; dayOffset++) {
    const targetDate = new Date(now.getTime() + dayOffset * 24 * 60 * 60 * 1000);
    const targetDay = targetDate.getDay(); // 0-6 (0 is Sunday)
    const targetDateStr = toISODateStr(targetDate); // YYYY-MM-DD format

    if (isSemesterEnded(settings.semesterEndDate, targetDateStr)) break;

    // Check if target date is in a holiday
    const isHoliday = settings.holidays?.some(h => targetDateStr >= h.startDate && targetDateStr <= h.endDate);
    if (isHoliday) continue;

    for (const subject of subjects) {
      const todayRecords = records.filter(r => r.subjectId === subject.id && r.date === targetDateStr);
      const hasLegacyRecord = todayRecords.some(r => !r.slot);
      if (hasLegacyRecord) {
        continue;
      }

      const todaySlots = subject.schedule.filter(slot => Number(slot.day) === targetDay);
      const classDurationMinutes = subject.isLab ? 120 : 60; // 2 hrs for lab, 1 hr for theory
      const postClassDelayMinutes = 10; // Prompt sent 10 mins AFTER class end
      
      todaySlots.forEach((slot, index) => {
        if (todayRecords.some(r => r.slot === slot.slot)) {
          return;
        }

        const [rawH, rawM] = slot.slot.split(':').map(Number);
        const hours = Number.isFinite(rawH) && rawH >= 0 && rawH <= 23 ? rawH : 9;
        const minutes = Number.isFinite(rawM) && rawM >= 0 && rawM <= 59 ? rawM : 0;
        const classDate = new Date(targetDate);
        classDate.setHours(hours, minutes, 0, 0);

        const isMeme = settings.toneMode === 'meme';

        // Pre-class reminder
        if (settings.preClassReminder !== false) {
          const triggerDate = new Date(classDate.getTime() - settings.reminderMinutesBefore * 60000);

          if (triggerDate.getTime() > now.getTime()) {
            notifications.push({
              title: isMeme ? 'Class Alert 🫡' : 'Upcoming Class',
              body: isMeme
                ? `${subject.name} starts in ${settings.reminderMinutesBefore}m. Time to convince yourself you'll pay attention today 🫡`
                : `${subject.name} starts in ${settings.reminderMinutesBefore} minutes.`,
              id: getReminderId(NOTIF_ID_DAILY_BASE, dayOffset, subject.id, index),
              schedule: { at: triggerDate },
              extra: { subjectId: subject.id, slot: slot.slot, date: targetDateStr, type: 'pre_class' },
              smallIcon: 'ic_launcher',
              iconColor: '#3B82F6',
            });
          }
        }

        // Post-class marking reminder: Sent 10 minutes AFTER class ENDS with 1-tap action buttons
        if (settings.postClassReminder !== false) {
          const postClassDate = new Date(classDate.getTime() + (classDurationMinutes + postClassDelayMinutes) * 60000);
          if (postClassDate.getTime() > now.getTime()) {
            notifications.push({
              title: isMeme ? 'Roll Call Reality Check 🍟' : 'Mark Attendance',
              body: isMeme
                ? `Did you actually attend ${subject.name} today, or are you marking present from the canteen? 🍟`
                : `Did you attend ${subject.name} today? Mark your attendance now!`,
              id: getReminderId(NOTIF_ID_POST_CLASS_BASE, dayOffset, subject.id, index),
              schedule: { at: postClassDate },
              extra: { subjectId: subject.id, slot: slot.slot, date: targetDateStr, type: 'post_class' },
              actionTypeId: 'ATTENDANCE_PROMPT',
              smallIcon: 'ic_launcher',
              iconColor: '#3B82F6',
            });
          }
        }
      });
    }
  }

  if (notifications.length > 0) {
    try {
      await LocalNotifications.schedule({ notifications });
    } catch (err) {
      console.warn('Failed to schedule daily class reminders:', err);
    }
  }

  // Also schedule morning daily lock screen digest and Sunday risk summary
  await scheduleDailyScheduleDigest(subjects, settings, records);
  await scheduleSundaySummary(subjects, records, settings);
};

/**
 * Cancel any pending pre-class and post-class notification for a subject today once attendance is marked
 */
const cancelTodayClassReminders = async (subjectId: string, slotTime?: string) => {
  try {
    const todayStr = toISODateStr(new Date());
    const pending = await LocalNotifications.getPending();
    const toCancel = pending.notifications
      .filter(n => {
        const isClassReminder = n.id >= NOTIF_ID_DAILY_BASE && n.id < NOTIF_ID_THRESHOLD_BASE;
        const matchesSubject = n.extra?.subjectId === subjectId;
        const matchesSlot = !slotTime || !n.extra?.slot || n.extra.slot === slotTime;
        const isTodayReminder = n.extra?.date
          ? n.extra.date === todayStr
          : ((n.id >= NOTIF_ID_DAILY_BASE && n.id < NOTIF_ID_DAILY_BASE + 100000) ||
             (n.id >= NOTIF_ID_POST_CLASS_BASE && n.id < NOTIF_ID_POST_CLASS_BASE + 100000));
        return isClassReminder && matchesSubject && matchesSlot && isTodayReminder;
      })
      .map(n => ({ id: n.id }));

    if (toCancel.length > 0) {
      await LocalNotifications.cancel({ notifications: toCancel });
    }
  } catch (err) {
    console.warn('Failed to cancel today class reminders', err);
  }
};


/**
 * 2 & 3. Threshold and Bunk Budget Warning Alerts
 * Called whenever attendance is marked.
 */
export const handleAttendanceAlerts = async (
  subject: Subject,
  oldRecords: AttendanceRecord[],
  newRecords: AttendanceRecord[],
  settings: AppSettings,
  slotTime?: string
) => {
  // If user just marked attendance for today, cancel any pending post-class marking prompt for this subject/slot
  await cancelTodayClassReminders(subject.id, slotTime);

  if (!settings.notificationsEnabled) return;

  const oldStats = calculateSubjectStats(subject, oldRecords, settings.semesterEndDate, settings.holidays, settings.globalThreshold);
  const newStats = calculateSubjectStats(subject, newRecords, settings.semesterEndDate, settings.holidays, settings.globalThreshold);
  
  const threshold = (subject.threshold ?? settings.globalThreshold) * 100;
  const subjectHash = getSubjectHash(subject.id);

  const isMeme = settings.toneMode === 'meme';

  // Threshold Alert: Just fell below threshold
  if (oldStats.attendancePct >= threshold && newStats.attendancePct < threshold) {
    try {
      await LocalNotifications.schedule({
        notifications: [
          {
            title: isMeme ? 'Danger Zone: Attendance Drop 💀' : 'Attendance Shortage Warning',
            body: isMeme
              ? `${subject.name} fell below ${Math.round(threshold)}%. The professor is currently drawing a red circle around your roll number 💀`
              : `Warning: Your attendance in ${subject.name} has fallen below ${Math.round(threshold)}%.`,
            id: NOTIF_ID_THRESHOLD_BASE + subjectHash,
            schedule: { at: new Date(Date.now() + 1000) }, // Immediate
            smallIcon: 'ic_launcher',
            iconColor: '#3B82F6',
          }
        ]
      });
    } catch (err) {
      console.warn('Failed to schedule threshold alert:', err);
    }
  }

  // Bunk Budget Alert: Bunk budget dropped to 3 or fewer (or negative)
  if (oldStats.bunkBudget > 3 && newStats.bunkBudget <= 3) {
    // Schedule for next morning 8AM per TRD §5
    const tomorrow8AM = new Date();
    tomorrow8AM.setDate(tomorrow8AM.getDate() + 1);
    tomorrow8AM.setHours(8, 0, 0, 0);

    try {
      await LocalNotifications.cancel({ notifications: [{ id: NOTIF_ID_STATUS_BASE + subjectHash }] });
    } catch {
      // ignore when not pending or unsupported
    }
    try {
      await LocalNotifications.schedule({
        notifications: [
          {
            title: isMeme ? 'Bunk Budget Critical 🚨' : 'Low Bunk Budget Warning',
            body: isMeme
              ? `${subject.name}: Only ${Math.max(0, newStats.bunkBudget)} bunks left. You are playing Russian roulette with your semester 💀`
              : `${subject.name}: Only ${Math.max(0, newStats.bunkBudget)} bunks left before falling below threshold.`,
            id: NOTIF_ID_STATUS_BASE + subjectHash,
            schedule: { at: tomorrow8AM },
            smallIcon: 'ic_launcher',
            iconColor: '#3B82F6',
          }
        ]
      });
    } catch (err) {
      console.warn('Failed to schedule bunk budget warning:', err);
    }
  }
};

const cancelSundaySummary = async () => {
  try {
    await LocalNotifications.cancel({ notifications: [{ id: NOTIF_ID_SUNDAY_SUMMARY }] });
  } catch {
    // ignore when unsupported or not pending
  }
};

/**
 * Sunday 8PM Summary Notification for subjects at risk
 */
const scheduleSundaySummary = async (
  subjects: Subject[],
  records: AttendanceRecord[],
  settings: AppSettings
) => {
  if (
    !settings.notificationsEnabled ||
    settings.holidayMode ||
    settings.sundaySummaryNotification === false ||
    isSemesterEnded(settings.semesterEndDate)
  ) {
    await cancelSundaySummary();
    return;
  }

  const atRiskSubjects = subjects.filter(s => {
    const stats = calculateSubjectStats(s, records, settings.semesterEndDate, settings.holidays, settings.globalThreshold);
    return stats.bunkBudget <= 5;
  });

  if (atRiskSubjects.length === 0) {
    await cancelSundaySummary();
    return;
  }

  const nextSunday = new Date();
  const day = nextSunday.getDay();
  const daysUntilSunday = day === 0 ? 0 : 7 - day;
  nextSunday.setDate(nextSunday.getDate() + daysUntilSunday);
  nextSunday.setHours(20, 0, 0, 0);
  // If it's already past 8 PM on Sunday, schedule for next Sunday
  if (nextSunday.getTime() <= Date.now()) {
    nextSunday.setDate(nextSunday.getDate() + 7);
  }

  const isMeme = settings.toneMode === 'meme';

  await cancelSundaySummary();

  try {
    await LocalNotifications.schedule({
      notifications: [
        {
          title: isMeme ? 'Sunday Reality Check 💀' : 'Weekly Attendance Summary',
          body: isMeme
            ? `${atRiskSubjects.length} subject(s) on life support. Plan your week before the professor plans your detention 💀`
            : `${atRiskSubjects.length} subject(s) are low on bunk budget. Review your schedule for the week.`,
          id: NOTIF_ID_SUNDAY_SUMMARY,
          schedule: { at: nextSunday },
          smallIcon: 'ic_launcher',
          iconColor: '#3B82F6',
        }
      ]
    });
  } catch (err) {
    console.warn('Failed to schedule Sunday summary:', err);
  }
};

/**
 * Morning Daily Schedule Digest Notification
 * Delivers a crisp summary of today's scheduled classes and overall safe bunks buffer.
 */
export const scheduleDailyScheduleDigest = async (
  subjects: Subject[],
  settings: AppSettings,
  records: AttendanceRecord[] = []
) => {
  try {
    const pending = await LocalNotifications.getPending();
    const digestPending = pending.notifications
      .filter(n => n.id >= NOTIF_ID_DAILY_DIGEST && n.id < NOTIF_ID_DAILY_DIGEST + 100)
      .map(n => ({ id: n.id }));

    if (digestPending.length > 0) {
      await LocalNotifications.cancel({ notifications: digestPending });
    }
  } catch (err) {
    console.warn('Failed to clear pending digest notifications:', err);
  }

  if (!settings.notificationsEnabled || !settings.dailyScheduleDigest || settings.holidayMode) {
    return;
  }

  const [rawHour, rawMin] = (settings.dailyDigestTime || '07:30').split(':').map(Number);
  const digestHour = Number.isFinite(rawHour) && rawHour >= 0 && rawHour <= 23 ? rawHour : 7;
  const digestMin = Number.isFinite(rawMin) && rawMin >= 0 && rawMin <= 59 ? rawMin : 30;
  const now = new Date();
  const isMeme = settings.toneMode === 'meme';

  let totalSafeBunks = 0;
  subjects.forEach(s => {
    const stats = calculateSubjectStats(s, records, settings.semesterEndDate, settings.holidays, settings.globalThreshold);
    totalSafeBunks += Math.max(0, stats.bunkBudget);
  });

  const thresholdPct = Math.round(settings.globalThreshold * 100);

  // Schedule for each of the next 7 days
  const digestNotifs: LocalNotificationSchema[] = [];
  for (let offset = 0; offset < 7; offset++) {
    const targetDate = new Date(now.getTime() + offset * 24 * 60 * 60 * 1000);
    const dayOfWeek = targetDate.getDay();
    const dateStr = toISODateStr(targetDate);

    if (isSemesterEnded(settings.semesterEndDate, dateStr)) break;

    // Skip if holiday
    const isHoliday = settings.holidays?.some(h => dateStr >= h.startDate && dateStr <= h.endDate);
    if (isHoliday) continue;

    // Count today's classes
    const classesToday = subjects.filter(s => s.schedule.some(sc => Number(sc.day) === dayOfWeek));
    if (classesToday.length === 0) continue;

    const notifDate = new Date(targetDate);
    notifDate.setHours(digestHour, digestMin, 0, 0);

    if (notifDate.getTime() > now.getTime()) {
      digestNotifs.push({
        title: isMeme 
          ? `Today's Roll Call: ${classesToday.length} Classes ☕`
          : `Today's Schedule: ${classesToday.length} Classes`,
        body: isMeme
          ? `${classesToday.map(c => c.name).join(', ')} • ${totalSafeBunks} safe bunks left. Stay awake today or say goodbye to your ${thresholdPct}% ☕`
          : `${classesToday.map(c => c.name).join(', ')} • ${totalSafeBunks} safe bunks remaining.`,
        id: NOTIF_ID_DAILY_DIGEST + offset,
        schedule: { at: notifDate },
        smallIcon: 'ic_launcher',
        iconColor: '#3B82F6',
      });
    }
  }

  if (digestNotifs.length > 0) {
    try {
      await LocalNotifications.schedule({ notifications: digestNotifs });
    } catch (err) {
      console.warn('Failed to schedule daily schedule digest:', err);
    }
  }
};

/** Cancels all pending local notifications (used on Factory Reset or Semester Archive). */
export const cancelAllNotifications = async () => {
  try {
    const pending = await LocalNotifications.getPending();
    if (pending.notifications.length > 0) {
      await LocalNotifications.cancel({
        notifications: pending.notifications.map((n) => ({ id: n.id })),
      });
    }
  } catch (err) {
    console.warn('Failed to cancel all notifications:', err);
  }
};

// Cancel all notifications for a specific subject
export const cancelSubjectNotifications = async (subjectId: string) => {
  const hash = getSubjectHash(subjectId);
  try {
    await LocalNotifications.cancel({ 
      notifications: [
        { id: NOTIF_ID_THRESHOLD_BASE + hash },
        { id: NOTIF_ID_STATUS_BASE + hash }
      ] 
    });
  } catch (err) {
    console.warn('Failed to cancel subject notifications:', err);
  }
  await cancelTodayClassReminders(subjectId);
};

const NOTIF_ID_APP_UPDATE = 7000000;

/**
 * Delivers a local notification when an app update is available.
 * Stores a version-specific flag in localStorage so user isn't spammed repeatedly for the same version.
 */
export const notifyAppUpdateAvailable = async (versionName: string) => {
  try {
    const hasPerm = await hasNotificationPermission();
    if (!hasPerm) return;

    const notifiedKey = `bunkcalc_notified_update_${versionName}`;
    if (typeof localStorage !== 'undefined' && localStorage.getItem(notifiedKey) === 'true') {
      return;
    }

    await LocalNotifications.schedule({
      notifications: [
        {
          id: NOTIF_ID_APP_UPDATE,
          title: `Update Available: BunkCalc v${versionName} 🚀`,
          body: `A new version is available! Tap the in-app banner or download button to update.`,
          schedule: { at: new Date(Date.now() + 1000) },
          smallIcon: 'ic_launcher',
          iconColor: '#3B82F6',
          extra: { type: 'app_update', version: versionName },
        },
      ],
    });

    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(notifiedKey, 'true');
    }
  } catch (err) {
    console.warn('Failed to schedule update notification:', err);
  }
};


