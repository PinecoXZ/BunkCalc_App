import { v4 as uuidv4 } from 'uuid';
import {
  collapseConsecutiveLabSlots,
  inferIsLabForCourse,
} from './scheduleUtils';
import { TIME_REGEX, sanitizeName } from './validation';
import type {
  ExtractedSection,
  ExtractedSlotDraft,
  ExtractedSubjectDraft,
  ExtractedTimetableResult,
  ExtractionEngine,
  TextBoxItem,
} from './timetableTypes';

const WEEKDAY_MAP: Array<{ pattern: RegExp; day: number }> = [
  { pattern: /^(sun|sunday)\b/i, day: 0 },
  { pattern: /^(mon|monday)\b/i, day: 1 },
  { pattern: /^(tue|tues|tuesday)\b/i, day: 2 },
  { pattern: /^(wed|wednesday)\b/i, day: 3 },
  { pattern: /^(thu|thur|thurs|thursday)\b/i, day: 4 },
  { pattern: /^(fri|friday)\b/i, day: 5 },
  { pattern: /^(sat|saturday)\b/i, day: 6 },
];

const NOISE_RE = /^(lunch(\s+break)?|tea(\s+break)?|short\s+break|break|recess|free|vacant|library|games|sports|nil|n\/a|na|-+|_+|\*+|x)$/i;
const SECTION_HEADING_RE = /(?:section|sec|batch|class)\s*[:\-#]?\s*([a-z0-9][a-z0-9_-]{0,20})/i;
const FACULTY_RE = /\b(?:prof\.?|dr\.?|mr\.?|ms\.?|mrs\.?)\s+[a-z][a-z.\s]{1,28}/i;
const PAREN_ROOM_RE = /\(([^()]{1,20})\)/g;
const EXPLICIT_ROOM_RE = /\b(?:room|rm|lh|cr|lt|block|hall)[-\s#:]*[a-z0-9-]{1,12}\b|\b[A-Z]{1,3}-\d{1,4}[A-Z]?\b/;
const SUBJECT_CODE_RE = /\b([A-Z]{2,5}[-\s]?\d{3,4}[A-Z]?)\b/;

export function normalizeSlotTime(raw: string): string | null {
  const cleaned = raw.trim();
  if (!cleaned) return null;

  const hmMatch = cleaned.match(/\b(\d{1,2})[:.](\d{2})(?:\s*(am|pm))?\b/i);
  if (hmMatch) {
    let hour = Number(hmMatch[1]);
    const minute = Number(hmMatch[2]);
    const meridiem = hmMatch[3]?.toLowerCase();
    if (!Number.isFinite(hour) || !Number.isFinite(minute) || minute < 0 || minute > 59) {
      return null;
    }
    if (meridiem === 'pm') {
      if (hour < 1 || hour > 12) return null;
      if (hour !== 12) hour += 12;
    } else if (meridiem === 'am') {
      if (hour < 1 || hour > 12) return null;
      if (hour === 12) hour = 0;
    } else if (hour < 0 || hour > 23) {
      return null;
    }
    const formatted = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    return TIME_REGEX.test(formatted) ? formatted : null;
  }

  const hourOnlyMatch = cleaned.match(/\b(\d{1,2})\s*(am|pm)\b/i);
  if (hourOnlyMatch) {
    let hour = Number(hourOnlyMatch[1]);
    const meridiem = hourOnlyMatch[2].toLowerCase();
    if (hour < 1 || hour > 12) return null;
    if (meridiem === 'pm' && hour !== 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;
    return `${String(hour).padStart(2, '0')}:00`;
  }

  return null;
}

export function parseWeekdayToken(raw: string): number | null {
  const token = raw.trim().replace(/[:.\-,]+$/, '');
  if (!token) return null;
  for (const entry of WEEKDAY_MAP) {
    if (entry.pattern.test(token)) {
      return entry.day;
    }
  }
  return null;
}

interface ParsedCell {
  subjectName: string;
  code?: string;
  room?: string;
  faculty?: string;
  isLab: boolean;
}

function parseCellDetails(rawText: string): ParsedCell | null {
  const collapsed = rawText.replace(/\s+/g, ' ').trim();
  if (!collapsed || collapsed.length < 2) return null;
  if (NOISE_RE.test(collapsed)) return null;
  if (parseWeekdayToken(collapsed) !== null || normalizeSlotTime(collapsed) !== null) {
    if (collapsed.split(' ').length <= 2 && /^[0-9:\-.\s(am|pm)]+$/i.test(collapsed)) {
      return null;
    }
  }

  let working = collapsed;
  let faculty: string | undefined;
  let room: string | undefined;
  let code: string | undefined;

  const facultyMatch = working.match(FACULTY_RE);
  if (facultyMatch) {
    faculty = sanitizeName(facultyMatch[0]);
    working = working.replace(facultyMatch[0], ' ');
  }

  working = working.replace(PAREN_ROOM_RE, (full, inner: string) => {
    const trimmedInner = inner.trim();
    if (
      !room &&
      (/\d/.test(trimmedInner) || /^(lh|cr|lt|room|lab)/i.test(trimmedInner))
    ) {
      room = sanitizeName(trimmedInner);
      return ' ';
    }
    return full;
  });

  if (!room) {
    const explicitRoomMatch = working.match(EXPLICIT_ROOM_RE);
    if (explicitRoomMatch) {
      room = sanitizeName(explicitRoomMatch[0]);
      working = working.replace(explicitRoomMatch[0], ' ');
    }
  }

  const codeMatch = working.match(SUBJECT_CODE_RE);
  if (codeMatch && working.replace(codeMatch[0], '').trim().length >= 2) {
    code = codeMatch[1].replace(/\s+/g, '-').toUpperCase();
  }

  const isLab = /\b(lab|laboratory|practical|pr)\b/i.test(working);
  const cleanedName = sanitizeName(
    working
      .replace(/[()[\],;/]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );

  if (!cleanedName || cleanedName.length < 2 || NOISE_RE.test(cleanedName)) {
    return null;
  }

  return {
    subjectName: cleanedName,
    code: code || undefined,
    room: room || undefined,
    faculty: faculty || undefined,
    isLab,
  };
}

interface RowCluster {
  y: number;
  items: TextBoxItem[];
}

function clusterIntoRows(items: TextBoxItem[]): RowCluster[] {
  if (items.length === 0) return [];
  const heights = items.map((b) => b.height).filter((h) => h > 0);
  const avgHeight =
    heights.length > 0 ? heights.reduce((sum, h) => sum + h, 0) / heights.length : 12;
  const tolerance = Math.max(8, avgHeight * 0.75);

  const sorted = [...items].sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: RowCluster[] = [];

  for (const item of sorted) {
    const existing = rows.find((r) => Math.abs(r.y - item.y) <= tolerance);
    if (existing) {
      existing.items.push(item);
      existing.y =
        existing.items.reduce((sum, it) => sum + it.y, 0) / existing.items.length;
    } else {
      rows.push({ y: item.y, items: [item] });
    }
  }

  rows.forEach((r) => r.items.sort((a, b) => a.x - b.x));
  return rows;
}

function itemCenterX(item: TextBoxItem): number {
  return item.x + (item.width || 0) / 2;
}

function columnDistance(item: TextBoxItem, col: { x: number; centerX: number; width: number }): number {
  const itemEnd = item.x + (item.width || 0);
  const colEnd = col.x + (col.width || 0);
  const overlap = Math.min(itemEnd, colEnd) - Math.max(item.x, col.x);
  if (overlap > 0) {
    return 0;
  }
  return Math.min(Math.abs(item.x - col.x), Math.abs(itemCenterX(item) - col.centerX));
}

/**
 * Normalizes a monotonic sequence of column/row times so implicit afternoon
 * slots (e.g. `12:00` followed by `01:00`) promote `01:00..06:59` -> `13:00..18:59`.
 */
function adjustAfternoonProgression(times: string[]): string[] {
  let crossedNoon = false;
  return times.map((t) => {
    const [h, m] = t.split(':').map(Number);
    if (h >= 12) {
      crossedNoon = true;
      return t;
    }
    if (crossedNoon && h >= 1 && h <= 7) {
      return `${String(h + 12).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
    }
    return t;
  });
}

function buildSubjectsFromEntries(
  entries: Array<{ day: number; slot: string; cell: ParsedCell }>
): ExtractedSubjectDraft[] {
  const byKey = new Map<string, ExtractedSubjectDraft>();

  for (const entry of entries) {
    const key = `${entry.cell.subjectName.toLowerCase()}::${entry.cell.isLab ? 'lab' : 'theory'}`;
    let draft = byKey.get(key);
    if (!draft) {
      draft = {
        id: uuidv4(),
        name: entry.cell.subjectName,
        code: entry.cell.code,
        credits: entry.cell.isLab ? 1 : 3,
        isLab: entry.cell.isLab,
        room: entry.cell.room,
        faculty: entry.cell.faculty,
        schedule: [],
        selected: true,
      };
      byKey.set(key, draft);
    } else {
      if (!draft.room && entry.cell.room) draft.room = entry.cell.room;
      if (!draft.faculty && entry.cell.faculty) draft.faculty = entry.cell.faculty;
      if (!draft.code && entry.cell.code) draft.code = entry.cell.code;
    }

    const alreadyHasSlot = draft.schedule.some(
      (s) => s.day === entry.day && s.slot === entry.slot
    );
    if (!alreadyHasSlot) {
      draft.schedule.push({
        day: entry.day,
        slot: entry.slot,
        room: entry.cell.room,
        faculty: entry.cell.faculty,
      });
    }
  }

  return Array.from(byKey.values());
}

function extractEntriesFromBlock(items: TextBoxItem[]): Array<{
  day: number;
  slot: string;
  cell: ParsedCell;
}> {
  const rows = clusterIntoRows(items);
  if (rows.length === 0) return [];

  // Orientation 1: Header row of normalized Times, rows below begin with Weekday tokens
  let timeHeaderRowIdx = -1;
  let bestTimeHeaderCols: Array<{ x: number; centerX: number; width: number; slot: string }> = [];

  rows.forEach((row, idx) => {
    const timeCols: Array<{ x: number; centerX: number; width: number; slot: string }> = [];
    for (const item of row.items) {
      const normalized = normalizeSlotTime(item.text);
      if (normalized) {
        timeCols.push({ x: item.x, centerX: itemCenterX(item), width: item.width || 0, slot: normalized });
      }
    }
    if (timeCols.length > bestTimeHeaderCols.length) {
      bestTimeHeaderCols = timeCols;
      timeHeaderRowIdx = idx;
    }
  });

  // Orientation 2: Header row of Weekday names, rows below begin with Times
  let dayHeaderRowIdx = -1;
  let bestDayHeaderCols: Array<{ x: number; centerX: number; width: number; day: number }> = [];

  rows.forEach((row, idx) => {
    const dayCols: Array<{ x: number; centerX: number; width: number; day: number }> = [];
    for (const item of row.items) {
      const day = parseWeekdayToken(item.text);
      if (day !== null) {
        dayCols.push({ x: item.x, centerX: itemCenterX(item), width: item.width || 0, day });
      }
    }
    if (dayCols.length > bestDayHeaderCols.length) {
      bestDayHeaderCols = dayCols;
      dayHeaderRowIdx = idx;
    }
  });

  const entries: Array<{ day: number; slot: string; cell: ParsedCell }> = [];

  if (bestTimeHeaderCols.length >= bestDayHeaderCols.length && bestTimeHeaderCols.length >= 1) {
    const adjustedTimes = adjustAfternoonProgression(bestTimeHeaderCols.map((c) => c.slot));
    const timeCols = bestTimeHeaderCols.map((col, idx) => ({
      ...col,
      slot: adjustedTimes[idx],
    }));

    for (let i = timeHeaderRowIdx + 1; i < rows.length; i++) {
      const row = rows[i];
      const dayItem = row.items.find((it) => parseWeekdayToken(it.text) !== null);
      if (!dayItem) continue;
      const day = parseWeekdayToken(dayItem.text);
      if (day === null) continue;

      const byCol = new Map<string, string[]>();
      for (const item of row.items) {
        if (item === dayItem) continue;
        let nearest = timeCols[0];
        let bestDist = columnDistance(item, nearest);
        for (let c = 1; c < timeCols.length; c++) {
          const dist = columnDistance(item, timeCols[c]);
          if (dist < bestDist) {
            bestDist = dist;
            nearest = timeCols[c];
          }
        }
        const bucket = byCol.get(nearest.slot) ?? [];
        bucket.push(item.text);
        byCol.set(nearest.slot, bucket);
      }

      for (const [slot, parts] of byCol.entries()) {
        const cell = parseCellDetails(parts.join(' '));
        if (cell) entries.push({ day, slot, cell });
      }
    }

    if (entries.length > 0) return entries;
  }

  if (bestDayHeaderCols.length >= 1) {
    const rawRowTimes: Array<{ rowIdx: number; slot: string; timeItem: TextBoxItem }> = [];
    for (let i = dayHeaderRowIdx + 1; i < rows.length; i++) {
      const row = rows[i];
      const timeItem = row.items.find((it) => normalizeSlotTime(it.text) !== null);
      if (!timeItem) continue;
      const slot = normalizeSlotTime(timeItem.text);
      if (slot) rawRowTimes.push({ rowIdx: i, slot, timeItem });
    }

    const adjustedSlots = adjustAfternoonProgression(rawRowTimes.map((r) => r.slot));
    rawRowTimes.forEach((r, idx) => {
      const slot = adjustedSlots[idx];
      const row = rows[r.rowIdx];
      const byDay = new Map<number, string[]>();
      for (const item of row.items) {
        if (item === r.timeItem) continue;
        let nearest = bestDayHeaderCols[0];
        let bestDist = columnDistance(item, nearest);
        for (let c = 1; c < bestDayHeaderCols.length; c++) {
          const dist = columnDistance(item, bestDayHeaderCols[c]);
          if (dist < bestDist) {
            bestDist = dist;
            nearest = bestDayHeaderCols[c];
          }
        }
        const bucket = byDay.get(nearest.day) ?? [];
        bucket.push(item.text);
        byDay.set(nearest.day, bucket);
      }

      for (const [day, parts] of byDay.entries()) {
        const cell = parseCellDetails(parts.join(' '));
        if (cell) entries.push({ day, slot, cell });
      }
    });

    if (entries.length > 0) return entries;
  }

  // Fallback: single-line text schedules containing weekday + time + subject on one row
  for (const row of rows) {
    const lineText = row.items.map((it) => it.text).join(' ');
    const tokens = lineText.split(/\s+/);
    let foundDay: number | null = null;
    for (const token of tokens) {
      const d = parseWeekdayToken(token);
      if (d !== null) {
        foundDay = d;
        break;
      }
    }
    const foundSlot = normalizeSlotTime(lineText);
    if (foundDay !== null && foundSlot) {
      const stripped = lineText
        .replace(/\b(sun|sunday|mon|monday|tue|tues|tuesday|wed|wednesday|thu|thur|thurs|thursday|fri|friday|sat|saturday)\b/gi, ' ')
        .replace(/\b\d{1,2}[:.]\d{2}(?:\s*(?:am|pm))?(?:\s*[-to]+\s*\d{1,2}[:.]\d{2}(?:\s*(?:am|pm))?)?/gi, ' ')
        .replace(/\b\d{1,2}\s*(?:am|pm)\b/gi, ' ');
      const cell = parseCellDetails(stripped);
      if (cell) entries.push({ day: foundDay, slot: foundSlot, cell });
    }
  }

  return entries;
}

function splitPageIntoSectionBlocks(
  pageBoxes: TextBoxItem[],
  pageNumber: number
): Array<{ sectionName: string; boxes: TextBoxItem[] }> {
  const rows = clusterIntoRows(pageBoxes);
  const headings: Array<{ y: number; name: string }> = [];

  for (const row of rows) {
    const line = row.items.map((it) => it.text).join(' ').trim();
    const match = line.match(SECTION_HEADING_RE);
    if (match && match[1]) {
      headings.push({ y: row.y, name: match[1].trim() });
    }
  }

  if (headings.length === 0) {
    return [
      {
        sectionName: pageNumber > 1 ? `Page ${pageNumber}` : 'Class Timetable',
        boxes: pageBoxes,
      },
    ];
  }

  const blocks: Array<{ sectionName: string; boxes: TextBoxItem[] }> = [];
  for (let i = 0; i < headings.length; i++) {
    const startY = headings[i].y - 5;
    const endY = i + 1 < headings.length ? headings[i + 1].y - 5 : Infinity;
    const slice = pageBoxes.filter((b) => b.y >= startY && b.y < endY);
    blocks.push({ sectionName: headings[i].name, boxes: slice });
  }
  return blocks;
}

function filterSectionsByHint(
  sections: ExtractedSection[],
  sectionHint?: string
): { sections: ExtractedSection[]; matched: boolean; warning?: string } {
  const hint = sectionHint?.trim().toLowerCase();
  if (!hint) {
    return { sections, matched: true };
  }

  const exact = sections.filter(
    (s) => s.sectionName.trim().toLowerCase() === hint
  );
  if (exact.length > 0) {
    return { sections: exact, matched: true };
  }

  const partial = sections.filter((s) =>
    s.sectionName.trim().toLowerCase().includes(hint)
  );
  if (partial.length > 0) {
    return { sections: partial, matched: true };
  }

  return {
    sections,
    matched: false,
    warning: `Section "${sectionHint?.trim()}" was not matched cleanly — showing all detected sections so you can pick yours.`,
  };
}

export function sanitizeExtractedResult(
  result: ExtractedTimetableResult,
  sectionHint?: string
): ExtractedTimetableResult {
  const warnings = [...result.warnings];
  const cleanSections: ExtractedSection[] = [];

  for (const sec of result.sections) {
    const secName = sanitizeName(sec.sectionName) || 'Class Timetable';
    const bySubject = new Map<string, ExtractedSubjectDraft>();

    for (const subj of sec.subjects) {
      const cleanName = sanitizeName(subj.name).slice(0, 40).trim();
      if (!cleanName || cleanName.length < 2 || NOISE_RE.test(cleanName)) continue;

      const validSlots: ExtractedSlotDraft[] = [];
      for (const sl of subj.schedule) {
        const day = Number(sl.day);
        const normalizedSlot = normalizeSlotTime(sl.slot);
        if (!Number.isInteger(day) || day < 0 || day > 6 || !normalizedSlot) continue;
        if (!validSlots.some((x) => x.day === day && x.slot === normalizedSlot)) {
          validSlots.push({
            day,
            slot: normalizedSlot,
            room: sl.room ? sanitizeName(sl.room) || undefined : undefined,
            faculty: sl.faculty ? sanitizeName(sl.faculty) || undefined : undefined,
          });
        }
      }

      if (validSlots.length === 0) continue;

      const isLab = Boolean(subj.isLab);
      const mergeKey = `${cleanName.toLowerCase()}::${isLab ? 'lab' : 'theory'}`;
      const existing = bySubject.get(mergeKey);
      if (!existing) {
        bySubject.set(mergeKey, {
          id: subj.id || uuidv4(),
          name: cleanName,
          code: subj.code ? sanitizeName(subj.code).toUpperCase() || undefined : undefined,
          credits:
            Number.isFinite(subj.credits) && subj.credits >= 1 && subj.credits <= 10
              ? Math.round(subj.credits)
              : isLab
                ? 1
                : 3,
          isLab,
          room: subj.room ? sanitizeName(subj.room) || undefined : undefined,
          faculty: subj.faculty ? sanitizeName(subj.faculty) || undefined : undefined,
          schedule: validSlots,
          selected: subj.selected !== false,
        });
      } else {
        for (const sl of validSlots) {
          if (!existing.schedule.some((x) => x.day === sl.day && x.slot === sl.slot)) {
            existing.schedule.push(sl);
          }
        }
      }
    }

    if (bySubject.size > 0) {
      const mergedList = Array.from(bySubject.values());
      const sectionNames = mergedList.map((d) => d.name);
      const normalizedSubjects = mergedList.map((draft) => {
        const effectiveIsLab = inferIsLabForCourse(
          draft.name,
          sectionNames,
          draft.schedule,
          draft.isLab
        );
        const { schedule } = collapseConsecutiveLabSlots(
          draft.schedule,
          effectiveIsLab
        );
        return {
          ...draft,
          isLab: effectiveIsLab,
          schedule,
        };
      });

      cleanSections.push({
        sectionName: secName,
        subjects: normalizedSubjects,
      });
    }
  }

  const filtered = filterSectionsByHint(cleanSections, sectionHint);
  if (filtered.warning && !warnings.includes(filtered.warning)) {
    warnings.push(filtered.warning);
  }

  return {
    sections: filtered.sections,
    rawSectionHintMatched: filtered.matched,
    warnings,
    sourceEngine: result.sourceEngine,
  };
}

export function parseTimetableFromBoxes(
  boxes: TextBoxItem[],
  options?: { sectionHint?: string; sourceEngine?: ExtractionEngine }
): ExtractedTimetableResult {
  const sourceEngine: ExtractionEngine = options?.sourceEngine ?? 'offline-pdf';
  if (boxes.length === 0) {
    return {
      sections: [],
      rawSectionHintMatched: true,
      warnings: ['No readable timetable text was detected in this file.'],
      sourceEngine,
    };
  }

  const byPage = new Map<number, TextBoxItem[]>();
  for (const item of boxes) {
    const page = item.page ?? 1;
    const arr = byPage.get(page) ?? [];
    arr.push(item);
    byPage.set(page, arr);
  }

  const extractedSections: ExtractedSection[] = [];
  for (const [pageNumber, pageBoxes] of Array.from(byPage.entries()).sort((a, b) => a[0] - b[0])) {
    const blocks = splitPageIntoSectionBlocks(pageBoxes, pageNumber);
    for (const block of blocks) {
      const entries = extractEntriesFromBlock(block.boxes);
      const subjects = buildSubjectsFromEntries(entries);
      if (subjects.length > 0) {
        extractedSections.push({
          sectionName: block.sectionName,
          subjects,
        });
      }
    }
  }

  const baseResult: ExtractedTimetableResult = {
    sections: extractedSections,
    rawSectionHintMatched: true,
    warnings:
      extractedSections.length === 0
        ? ['Could not detect a weekday/time grid automatically. Try uploading a clear timetable photo/PDF for AI scanning or enter subjects manually.']
        : [],
    sourceEngine,
  };

  return sanitizeExtractedResult(baseResult, options?.sectionHint);
}
