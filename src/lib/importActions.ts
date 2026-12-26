import { v4 as uuidv4 } from 'uuid';
import type { Holiday, Subject } from './types';
import { normalizeSubjectSchedule } from './scheduleUtils';
import { sanitizeName } from './validation';

const MAX_SUBJECT_NAME_LEN = 40;

const clampCredits = (credits?: number, isLab?: boolean): number => {
  if (typeof credits === 'number' && Number.isFinite(credits)) {
    return Math.min(10, Math.max(1, Math.round(credits)));
  }
  return isLab ? 1 : 3;
};

export interface MergeSubjectsResult {
  subjects: Subject[];
  added: number;
  merged: number;
}

/**
 * Merges imported timetable subjects into an existing list by case-insensitive
 * subject name or course code (keeping theory and lab courses separate),
 * appending only unique schedule slots with metadata and syncing course fields.
 */
export function mergeSubjectLists(
  existing: Subject[],
  imported: Subject[]
): MergeSubjectsResult {
  const nextSubjects: Subject[] = existing.map((s) => ({
    ...s,
    schedule: [...s.schedule],
  }));
  const mergedIds = new Set<string>();
  let added = 0;

  for (const candidate of imported) {
    const cleanName = sanitizeName(candidate.name).slice(0, MAX_SUBJECT_NAME_LEN).trim();
    if (!cleanName) continue;
    const candidateName = cleanName.toLowerCase();
    const candidateCode = candidate.code?.trim().toLowerCase();
    const candidateIsLab = Boolean(candidate.isLab);
    const match = nextSubjects.find((item) => {
      if (Boolean(item.isLab) !== candidateIsLab) return false;
      if (item.name.trim().toLowerCase() === candidateName) return true;
      if (candidateCode && item.code?.trim().toLowerCase() === candidateCode) return true;
      return false;
    });

    if (match) {
      let slotAdded = false;
      for (const incomingSlot of candidate.schedule) {
        const alreadyExists = match.schedule.some(
          (existingSlot) =>
            Number(existingSlot.day) === Number(incomingSlot.day) &&
            existingSlot.slot === incomingSlot.slot
        );
        if (!alreadyExists) {
          match.schedule.push({
            day: Number(incomingSlot.day),
            slot: String(incomingSlot.slot),
            ...(incomingSlot.room ? { room: sanitizeName(incomingSlot.room) || undefined } : {}),
            ...(incomingSlot.faculty ? { faculty: sanitizeName(incomingSlot.faculty) || undefined } : {}),
          });
          slotAdded = true;
        }
      }
      if (match.isLab) {
        Object.assign(match, normalizeSubjectSchedule(match));
      }
      if (!match.room && candidate.room) match.room = candidate.room;
      if (!match.faculty && candidate.faculty) match.faculty = candidate.faculty;
      if (!match.code && candidate.code) match.code = candidate.code;
      if (!match.credits && candidate.credits) match.credits = clampCredits(candidate.credits, candidateIsLab);
      if (slotAdded) mergedIds.add(match.id);
    } else {
      const cleanCandidate = normalizeSubjectSchedule({
        ...candidate,
        id: candidate.id || uuidv4(),
        name: cleanName,
        credits: clampCredits(candidate.credits, candidateIsLab),
        isLab: candidateIsLab,
        attendedSoFar: candidate.attendedSoFar ?? 0,
        missedSoFar: candidate.missedSoFar ?? 0,
      });
      nextSubjects.push(cleanCandidate);
      added += 1;
    }
  }

  return { subjects: nextSubjects, added, merged: mergedIds.size };
}

export interface TimetableImportNotice {
  title: string;
  message: string;
  type: 'success';
}

export interface TimetableImportStoreActions {
  replaceAllSubjectsWithReset: (subjects: Subject[]) => Promise<boolean>;
  mergeImportedSubjects: (
    subjects: Subject[]
  ) => Promise<{ ok: boolean; added: number; merged: number }>;
  getStorageError: () => string | null;
}

/**
 * Applies an imported timetable via replace or merge strategy and returns
 * a uniform user-facing confirmation notice (or throws the store error).
 */
export async function executeTimetableImport(
  imported: Subject[],
  strategy: 'merge' | 'replace',
  actions: TimetableImportStoreActions
): Promise<TimetableImportNotice> {
  if (strategy === 'replace') {
    const ok = await actions.replaceAllSubjectsWithReset(imported);
    if (!ok) {
      throw new Error(actions.getStorageError() || 'Failed to replace timetable.');
    }
    return {
      title: 'Timetable Replaced',
      message: `Loaded ${imported.length} subject(s) from your uploaded timetable.`,
      type: 'success',
    };
  }

  const res = await actions.mergeImportedSubjects(imported);
  if (!res.ok) {
    throw new Error(actions.getStorageError() || 'Failed to import timetable.');
  }
  return {
    title: 'Timetable Imported',
    message: `Added ${res.added} new subject(s) and updated ${res.merged} existing subject(s).`,
    type: 'success',
  };
}

/**
 * Filters out holidays already present in `existing` (or duplicated within
 * `incoming`) matching on `startDate|endDate|lowercased name`.
 */
export function deduplicateHolidays(
  incoming: Holiday[],
  existing: Holiday[]
): Holiday[] {
  const existingKeys = new Set(
    existing.map(
      (h) => `${h.startDate}|${h.endDate}|${h.name.trim().toLowerCase()}`
    )
  );
  const unique: Holiday[] = [];
  for (const h of incoming) {
    const key = `${h.startDate}|${h.endDate}|${h.name.trim().toLowerCase()}`;
    if (!existingKeys.has(key)) {
      existingKeys.add(key);
      unique.push(h);
    }
  }
  return unique;
}
