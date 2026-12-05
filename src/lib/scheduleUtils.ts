import type { AttendanceRecord, ScheduleSlot, Subject } from './types';

const THEORY_DURATION_MINUTES = 60;
const LAB_DURATION_MINUTES = 120;
/** Any same-day slots for a 2h lab starting less than 110 min apart belong to one lab block. */
const LAB_CONSECUTIVE_GAP_MINUTES = 110;

function parseSlotMinutes(slot: string): number {
  const [hStr, mStr] = (slot || '').split(':');
  const h = Number(hStr);
  const m = Number(mStr);
  const safeH = Number.isFinite(h) && h >= 0 && h <= 23 ? h : 9;
  const safeM = Number.isFinite(m) && m >= 0 && m <= 59 ? m : 0;
  return safeH * 60 + safeM;
}

function formatMinutesToHHMM(totalMinutes: number): string {
  const normalized = ((Math.round(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatSlotRange(slot: string, isLab?: boolean): string {
  const startMin = parseSlotMinutes(slot);
  const endMin =
    startMin + (isLab ? LAB_DURATION_MINUTES : THEORY_DURATION_MINUTES);
  return `${formatMinutesToHHMM(startMin)} – ${formatMinutesToHHMM(endMin)}`;
}

function hasConsecutiveSameDaySlots(
  schedule: ReadonlyArray<{ day: number; slot: string }>
): boolean {
  const byDay = new Map<number, number[]>();
  for (const s of schedule) {
    const day = Number(s.day);
    const list = byDay.get(day) ?? [];
    list.push(parseSlotMinutes(s.slot));
    byDay.set(day, list);
  }
  for (const mins of byDay.values()) {
    if (mins.length < 2) continue;
    mins.sort((a, b) => a - b);
    for (let i = 1; i < mins.length; i++) {
      const diff = mins[i] - mins[i - 1];
      if (diff > 0 && diff < LAB_CONSECUTIVE_GAP_MINUTES) {
        return true;
      }
    }
  }
  return false;
}

export function inferIsLabForCourse(
  name: string,
  allNames: ReadonlyArray<string>,
  schedule?: ReadonlyArray<{ day: number; slot: string }>,
  explicitIsLab?: boolean
): boolean {
  if (explicitIsLab) return true;
  const clean = name.trim();
  if (/\b(lab|laboratory|practical|pr)\b/i.test(clean)) {
    return true;
  }
  if (/^[A-Za-z0-9]{3,12}L$/i.test(clean) && schedule && hasConsecutiveSameDaySlots(schedule)) {
    const baseLower = clean.slice(0, -1).toLowerCase();
    const hasSiblingTheory = allNames.some(
      (other) => other.trim().toLowerCase() === baseLower
    );
    if (hasSiblingTheory) {
      return true;
    }
  }
  return false;
}

interface CollapsedSlotRemap {
  day: number;
  fromSlot: string;
  toSlot: string;
}

export function collapseConsecutiveLabSlots<
  T extends { day: number; slot: string; room?: string; faculty?: string },
>(
  schedule: ReadonlyArray<T>,
  isLab?: boolean
): {
  schedule: T[];
  remappedSlots: CollapsedSlotRemap[];
} {
  const sorted = [...schedule]
    .map((s) => ({ ...s, day: Number(s.day) }))
    .sort((a, b) => {
      if (a.day !== b.day) return a.day - b.day;
      return parseSlotMinutes(a.slot) - parseSlotMinutes(b.slot);
    });

  // Deduplicate exact (day, slot)
  const deduped: T[] = [];
  const exactKeys = new Set<string>();
  for (const item of sorted) {
    const key = `${item.day}-${item.slot}`;
    if (exactKeys.has(key)) continue;
    exactKeys.add(key);
    deduped.push(item);
  }

  if (!isLab) {
    return { schedule: deduped, remappedSlots: [] };
  }

  const collapsed: T[] = [];
  const remappedSlots: CollapsedSlotRemap[] = [];

  for (const item of deduped) {
    const lastKept = collapsed[collapsed.length - 1];
    if (lastKept && lastKept.day === item.day) {
      const gap = parseSlotMinutes(item.slot) - parseSlotMinutes(lastKept.slot);
      if (gap > 0 && gap < LAB_CONSECUTIVE_GAP_MINUTES) {
        if (!lastKept.room && item.room) lastKept.room = item.room;
        if (!lastKept.faculty && item.faculty) lastKept.faculty = item.faculty;
        remappedSlots.push({
          day: item.day,
          fromSlot: item.slot,
          toSlot: lastKept.slot,
        });
        continue;
      }
    }
    collapsed.push(item);
  }

  return { schedule: collapsed, remappedSlots };
}

export function normalizeSubjectSchedule(subject: Subject): Subject {
  const { schedule } = collapseConsecutiveLabSlots<ScheduleSlot>(
    subject.schedule || [],
    subject.isLab
  );
  return { ...subject, schedule };
}

function getLocalWeekdayFromIso(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return -1;
  return new Date(y, m - 1, d).getDay();
}

export function normalizeLabSubjectsAndRecords(
  subjects: Subject[],
  records: AttendanceRecord[]
): {
  subjects: Subject[];
  records: AttendanceRecord[];
  changedSubjects: boolean;
  changedRecords: boolean;
} {
  const allNames = subjects.map((s) => s.name);
  let changedSubjects = false;
  const remapsBySubject = new Map<string, CollapsedSlotRemap[]>();

  const nextSubjects = subjects.map((sub) => {
    const isLab = inferIsLabForCourse(
      sub.name,
      allNames,
      sub.schedule,
      Boolean(sub.isLab)
    );
    const { schedule, remappedSlots } = collapseConsecutiveLabSlots<ScheduleSlot>(
      sub.schedule || [],
      isLab
    );
    const slotCountChanged = schedule.length !== (sub.schedule || []).length;
    const isLabChanged = isLab !== Boolean(sub.isLab);

    if (isLabChanged || slotCountChanged) {
      changedSubjects = true;
    }
    if (remappedSlots.length > 0) {
      remapsBySubject.set(sub.id, remappedSlots);
    }

    return isLabChanged || slotCountChanged
      ? { ...sub, isLab, schedule }
      : sub;
  });

  if (remapsBySubject.size === 0) {
    return {
      subjects: nextSubjects,
      records,
      changedSubjects,
      changedRecords: false,
    };
  }

  let changedRecords = false;
  const remappedRecords = records.map((rec) => {
    const remaps = remapsBySubject.get(rec.subjectId);
    if (!remaps || !rec.slot) return rec;
    const weekday = getLocalWeekdayFromIso(rec.date);
    const match = remaps.find(
      (r) => r.day === weekday && r.fromSlot === rec.slot
    );
    if (!match) return rec;
    changedRecords = true;
    return { ...rec, slot: match.toSlot };
  });

  // Dedupe records that collapsed onto the same (subjectId, date, slot)
  const dedupedRecords: AttendanceRecord[] = [];
  const seenKeys = new Set<string>();
  for (const rec of remappedRecords) {
    const remaps = remapsBySubject.get(rec.subjectId);
    if (!remaps) {
      dedupedRecords.push(rec);
      continue;
    }
    const key = `${rec.subjectId}|${rec.date}|${rec.slot ?? ''}`;
    if (seenKeys.has(key)) {
      changedRecords = true;
      continue;
    }
    seenKeys.add(key);
    dedupedRecords.push(rec);
  }

  return {
    subjects: nextSubjects,
    records: dedupedRecords,
    changedSubjects,
    changedRecords,
  };
}
