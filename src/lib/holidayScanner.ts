import { isAiScanConfigured, requestAiStructuredJson } from './aiTimetable';
import { extractPositionedTextFromPdf } from './pdfTextExtractor';
import {
  prepareImageFileFrameForAi,
  rasterizePdfBytesForAi,
  shouldUseOcrForPdfText,
  validateTimetableFile,
} from './timetableExtractors';
import type { TextBoxItem } from './timetableTypes';
import type { Holiday } from './types';
import { isValidISODate, sanitizeName } from './validation';

export type HolidayCategory = 'holiday' | 'exam' | 'event';

export interface ExtractedHolidayDraft {
  id: string;
  name: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  category: HolidayCategory;
  selected: boolean;
  alreadyExists: boolean;
}

export interface ExtractedHolidayCalendarResult {
  holidays: ExtractedHolidayDraft[];
  detectedSemesterEndDate?: string;
  warnings: string[];
  sourceEngine: 'offline-pdf' | 'offline-ocr' | 'ai-vision';
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const HOLIDAY_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    semesterEndDate: { type: 'STRING', nullable: true },
    holidays: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          name: { type: 'STRING' },
          startDate: { type: 'STRING' },
          endDate: { type: 'STRING' },
          category: { type: 'STRING' },
        },
        required: ['name', 'startDate', 'endDate'],
      },
    },
  },
  required: ['holidays'],
};

function buildHolidayExtractionPrompt(yearHint?: number): string {
  const activeYear = yearHint || new Date().getFullYear();
  return [
    'Extract all non-teaching holidays, vacations, fest breaks, and examination periods from the provided academic calendar image or PDF.',
    'Return JSON matching the response schema strictly.',
    'Rules:',
    `- Default academic reference year if a date omits a year: ${activeYear}. Pay close attention to academic session spans like "${activeYear}-${String((activeYear + 1) % 100).padStart(2, '0')}" where Jan-Jun belong to ${activeYear + 1}.`,
    '- Format every date strictly as ISO "YYYY-MM-DD".',
    '- For single-day holidays, set startDate and endDate to the same "YYYY-MM-DD".',
    '- For multi-day breaks or exam windows (e.g. Mid-Semester Exam, End-Semester Exam, Puja Vacation, Diwali Break, Winter Break), merge consecutive days into a single entry with startDate and endDate.',
    '- Set category to "exam" for Mid-Sem/End-Sem/Practical exam breaks, "event" for college fests/annual day/convocation where regular classes are suspended, and "holiday" for public/festival holidays & vacations.',
    '- Skip regular administrative milestones like "Classes Begin", "Semester Commencement", "Course Registration", "Hostel Reporting", or "Result Declaration" unless classes are explicitly closed.',
    '- If the calendar states the Last Instructional Day / Last Teaching Day / Classes End date for the semester, set semesterEndDate to that "YYYY-MM-DD"; otherwise set semesterEndDate to null.',
  ].join('\n');
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function toIsoDate(year: number, month: number, day: number): string | null {
  if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  const iso = `${year}-${pad2(month)}-${pad2(day)}`;
  return isValidISODate(iso) ? iso : null;
}

function classifyHolidayCategory(name: string): HolidayCategory {
  const lower = name.toLowerCase();
  if (/\b(exam|examination|mid[\s-]?sem|end[\s-]?sem|viva|test)\b/i.test(lower)) {
    return 'exam';
  }
  if (/\b(fest|cultural|sports|convocation|annual\s+day|symposium|techfest)\b/i.test(lower)) {
    return 'event';
  }
  return 'holiday';
}

function makeExistingKeySet(existingHolidays: Holiday[] = []): Set<string> {
  return new Set(
    existingHolidays.map(
      (h) => `${h.startDate}|${h.endDate}|${sanitizeName(h.name).toLowerCase()}`
    )
  );
}

export function sanitizeScannedHolidays(
  raw: {
    holidays: Array<{
      name?: string;
      startDate?: string;
      endDate?: string;
      category?: string;
    }>;
    semesterEndDate?: string | null;
  },
  options: {
    existingHolidays?: Holiday[];
    sourceEngine: 'offline-pdf' | 'offline-ocr' | 'ai-vision';
  }
): ExtractedHolidayCalendarResult {
  const warnings: string[] = [];
  const existingKeys = makeExistingKeySet(options.existingHolidays);
  const seenKeys = new Set<string>();
  const drafts: ExtractedHolidayDraft[] = [];

  for (let i = 0; i < (raw.holidays || []).length; i++) {
    const item = raw.holidays[i];
    const cleanName = sanitizeName(item.name || '').slice(0, 60);
    let start = (item.startDate || '').trim().slice(0, 10);
    let end = (item.endDate || start).trim().slice(0, 10);

    if (!cleanName || !isValidISODate(start)) {
      continue;
    }
    if (!isValidISODate(end)) {
      end = start;
    }
    if (end < start) {
      const tmp = start;
      start = end;
      end = tmp;
    }

    const dedupeKey = `${start}|${end}|${cleanName.toLowerCase()}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);

    const rawCat = (item.category || '').toLowerCase();
    const category: HolidayCategory =
      rawCat === 'exam' || rawCat === 'event' || rawCat === 'holiday'
        ? rawCat
        : classifyHolidayCategory(cleanName);

    const alreadyExists = existingKeys.has(dedupeKey);
    drafts.push({
      id: `scan-h-${i}-${start}`,
      name: cleanName,
      startDate: start,
      endDate: end,
      category,
      alreadyExists,
      selected: !alreadyExists,
    });
  }

  drafts.sort((a, b) => a.startDate.localeCompare(b.startDate));

  const candidateEnd =
    typeof raw.semesterEndDate === 'string'
      ? raw.semesterEndDate.trim().slice(0, 10)
      : '';
  const detectedSemesterEndDate = isValidISODate(candidateEnd)
    ? candidateEnd
    : undefined;

  if (drafts.length === 0) {
    warnings.push(
      'No valid holidays or exam breaks were detected. Try a clearer photo cropped to the holiday list.'
    );
  }

  return {
    holidays: drafts,
    detectedSemesterEndDate,
    warnings,
    sourceEngine: options.sourceEngine,
  };
}

function inferAcademicYears(
  rawText: string,
  yearHint?: number
): { startYear: number; endYear: number } {
  const sessionMatch = rawText.match(/\b(20\d{2})\s*[-/–]\s*(?:20)?(\d{2})\b/);
  if (sessionMatch) {
    const y1 = Number(sessionMatch[1]);
    const y2Short = Number(sessionMatch[2]);
    const y2 = y2Short < 100 ? Math.floor(y1 / 100) * 100 + y2Short : y2Short;
    if (y2 >= y1 && y2 - y1 <= 1) {
      return { startYear: y1, endYear: y2 };
    }
  }
  const singleYearMatch = rawText.match(/\b(20\d{2})\b/);
  const base = yearHint || (singleYearMatch ? Number(singleYearMatch[1]) : new Date().getFullYear());
  return { startYear: base, endYear: base };
}

function resolveSessionYear(
  month: number,
  explicitYear: number | undefined,
  years: { startYear: number; endYear: number }
): number {
  if (explicitYear) return explicitYear;
  if (years.endYear > years.startYear && month <= 6) {
    return years.endYear;
  }
  return years.startYear;
}

function parseNumericDateToken(
  token: string,
  fallbackYear: number
): string | null {
  const isoMatch = token.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  if (isoMatch) {
    return toIsoDate(Number(isoMatch[1]), Number(isoMatch[2]), Number(isoMatch[3]));
  }
  const dmyMatch = token.match(/^(\d{1,2})[-/.](\d{1,2})(?:[-/.](\d{2,4}))?$/);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const month = Number(dmyMatch[2]);
    let year = dmyMatch[3] ? Number(dmyMatch[3]) : fallbackYear;
    if (year < 100) year += 2000;
    return toIsoDate(year, month, day);
  }
  return null;
}

interface ParsedLineDates {
  startDate: string;
  endDate: string;
  labelRemainder: string;
}

function extractDatesFromLine(
  line: string,
  years: { startYear: number; endYear: number }
): ParsedLineDates | null {
  const monthNames = Object.keys(MONTH_MAP).join('|');

  // 1. Named cross-month or same-month range:
  // "12 Oct - 20 Oct 2026" | "12 - 20 Oct 2026" | "12th Oct to 20th Nov, 2026"
  const rangeDayMonthRe = new RegExp(
    `(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:(${monthNames})\\b\\.?\\s*(?:,?\\s*(20\\d{2}))?)?\\s*(?:-|–|—|to)\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s+(${monthNames})\\b\\.?(?:\\s*,?\\s*(20\\d{2}))?`,
    'i'
  );
  const m1 = line.match(rangeDayMonthRe);
  if (m1) {
    const d2 = Number(m1[4]);
    const mon2 = MONTH_MAP[m1[5].toLowerCase()];
    const y2Explicit = m1[6] ? Number(m1[6]) : undefined;
    const y2 = resolveSessionYear(mon2, y2Explicit, years);

    const d1 = Number(m1[1]);
    const mon1 = m1[2] ? MONTH_MAP[m1[2].toLowerCase()] : mon2;
    const y1Explicit = m1[3] ? Number(m1[3]) : y2Explicit;
    const y1 = resolveSessionYear(mon1, y1Explicit, years);

    const s = toIsoDate(y1, mon1, d1);
    const e = toIsoDate(y2, mon2, d2);
    if (s && e) {
      return {
        startDate: s,
        endDate: e,
        labelRemainder: line.replace(m1[0], ' '),
      };
    }
  }

  // 2. Month-first range: "Oct 12 - Oct 20, 2026" or "Oct 12 - 20, 2026"
  const monthFirstRangeRe = new RegExp(
    `\\b(${monthNames})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:-|–|—|to)\\s*(?:(${monthNames})\\.?\\s+)?(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(20\\d{2}))?`,
    'i'
  );
  const m2 = line.match(monthFirstRangeRe);
  if (m2) {
    const mon1 = MONTH_MAP[m2[1].toLowerCase()];
    const d1 = Number(m2[2]);
    const mon2 = m2[3] ? MONTH_MAP[m2[3].toLowerCase()] : mon1;
    const d2 = Number(m2[4]);
    const yExplicit = m2[5] ? Number(m2[5]) : undefined;
    const s = toIsoDate(resolveSessionYear(mon1, yExplicit, years), mon1, d1);
    const e = toIsoDate(resolveSessionYear(mon2, yExplicit, years), mon2, d2);
    if (s && e) {
      return {
        startDate: s,
        endDate: e,
        labelRemainder: line.replace(m2[0], ' '),
      };
    }
  }

  // 3. Numeric range: "12/10/2026 - 20/10/2026" or "2026-10-12 to 2026-10-20"
  const numToken = '(?:\\d{4}[-/.]\\d{1,2}[-/.]\\d{1,2}|\\d{1,2}[-/.]\\d{1,2}(?:[-/.]\\d{2,4})?)';
  const numRangeRe = new RegExp(`(${numToken})\\s*(?:-|–|—|to)\\s*(${numToken})`, 'i');
  const m3 = line.match(numRangeRe);
  if (m3) {
    const s = parseNumericDateToken(m3[1], years.startYear);
    const e = parseNumericDateToken(m3[2], years.startYear);
    if (s && e) {
      return {
        startDate: s,
        endDate: e,
        labelRemainder: line.replace(m3[0], ' '),
      };
    }
  }

  // 4. Single named day-month or month-day: "15 Aug 2026", "Aug 15, 2026", "15th August"
  const singleDmRe = new RegExp(
    `(\\d{1,2})(?:st|nd|rd|th)?\\s+(${monthNames})\\b\\.?(?:\\s*,?\\s*(20\\d{2}))?`,
    'i'
  );
  const m4 = line.match(singleDmRe);
  if (m4) {
    const day = Number(m4[1]);
    const mon = MONTH_MAP[m4[2].toLowerCase()];
    const yExplicit = m4[3] ? Number(m4[3]) : undefined;
    const iso = toIsoDate(resolveSessionYear(mon, yExplicit, years), mon, day);
    if (iso) {
      return {
        startDate: iso,
        endDate: iso,
        labelRemainder: line.replace(m4[0], ' '),
      };
    }
  }

  const singleMdRe = new RegExp(
    `\\b(${monthNames})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(20\\d{2}))?`,
    'i'
  );
  const m5 = line.match(singleMdRe);
  if (m5) {
    const mon = MONTH_MAP[m5[1].toLowerCase()];
    const day = Number(m5[2]);
    const yExplicit = m5[3] ? Number(m5[3]) : undefined;
    const iso = toIsoDate(resolveSessionYear(mon, yExplicit, years), mon, day);
    if (iso) {
      return {
        startDate: iso,
        endDate: iso,
        labelRemainder: line.replace(m5[0], ' '),
      };
    }
  }

  // 5. Single numeric date
  const singleNumRe = new RegExp(`\\b(${numToken})\\b`);
  const m6 = line.match(singleNumRe);
  if (m6) {
    const iso = parseNumericDateToken(m6[1], years.startYear);
    if (iso) {
      return {
        startDate: iso,
        endDate: iso,
        labelRemainder: line.replace(m6[0], ' '),
      };
    }
  }

  return null;
}

function cleanHolidayEventLabel(remainder: string): string {
  let label = remainder
    .replace(/^\s*(?:\d+[.)]|[•\-–—])\s*/, '')
    .replace(/\((?:mon|tue|wed|thu|fri|sat|sun|monday|tuesday|wednesday|thursday|friday|saturday|sunday)[^)]*\)/gi, ' ')
    .replace(/\b(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun)\b/gi, ' ')
    .replace(/[|:\t]+/g, ' ')
    .replace(/^[\s\-–—,:;./]+|[\s\-–—,:;./]+$/g, '');
  label = sanitizeName(label);
  return label;
}

const SKIP_ADMIN_MILESTONE_RE =
  /\b(commencement|classes?\s+(?:begin|start|resume)|reopening|registration|enrollment|hostel\s+reporting|orientation|result\s+(?:declaration|publication)|academic\s+calendar|sl\.?\s*no)\b/i;

const SEMESTER_END_RE =
  /\b(last\s+(?:instructional|teaching|working)\s+day|classes?\s+end|end\s+of\s+classes|closing\s+of\s+classes|semester\s+ends?)\b/i;

export function parseHolidaysFromCalendarText(
  rawText: string,
  options?: {
    yearHint?: number;
    existingHolidays?: Holiday[];
    sourceEngine?: 'offline-pdf' | 'offline-ocr';
  }
): ExtractedHolidayCalendarResult {
  const years = inferAcademicYears(rawText, options?.yearHint);
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const parsedHolidays: Array<{
    name: string;
    startDate: string;
    endDate: string;
    category: HolidayCategory;
  }> = [];
  let detectedSemesterEndDate: string | null = null;

  for (const line of lines) {
    const dateInfo = extractDatesFromLine(line, years);
    if (!dateInfo) continue;

    if (SEMESTER_END_RE.test(line)) {
      detectedSemesterEndDate = dateInfo.endDate;
      continue;
    }

    const label = cleanHolidayEventLabel(dateInfo.labelRemainder);
    if (!label || label.length < 3) continue;

    const category = classifyHolidayCategory(label);
    if (category === 'holiday' && SKIP_ADMIN_MILESTONE_RE.test(label)) {
      continue;
    }

    parsedHolidays.push({
      name: label,
      startDate: dateInfo.startDate,
      endDate: dateInfo.endDate,
      category,
    });
  }

  return sanitizeScannedHolidays(
    {
      holidays: parsedHolidays,
      semesterEndDate: detectedSemesterEndDate,
    },
    {
      existingHolidays: options?.existingHolidays,
      sourceEngine: options?.sourceEngine ?? 'offline-ocr',
    }
  );
}

function pdfTextBoxesToLines(boxes: TextBoxItem[]): string {
  const sorted = [...boxes].sort((a, b) => {
    const pDiff = (a.page ?? 1) - (b.page ?? 1);
    if (pDiff !== 0) return pDiff;
    const yDiff = a.y - b.y;
    if (Math.abs(yDiff) > 6) return yDiff;
    return a.x - b.x;
  });

  const rows: string[] = [];
  let currentRow: string[] = [];
  let lastY: number | null = null;
  let lastPage: number | null = null;

  for (const box of sorted) {
    const page = box.page ?? 1;
    if (lastPage !== page || lastY === null || Math.abs(box.y - lastY) > 6) {
      if (currentRow.length > 0) {
        rows.push(currentRow.join(' '));
      }
      currentRow = [box.text];
      lastY = box.y;
      lastPage = page;
    } else {
      currentRow.push(box.text);
    }
  }
  if (currentRow.length > 0) {
    rows.push(currentRow.join(' '));
  }
  return rows.join('\n');
}

export async function extractHolidaysWithAi(
  frames: Array<{ mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf'; base64Data: string }>,
  options?: {
    apiKey?: string;
    yearHint?: number;
    existingHolidays?: Holiday[];
  }
): Promise<ExtractedHolidayCalendarResult> {
  const parsed = await requestAiStructuredJson<{
    semesterEndDate?: string | null;
    holidays?: Array<{
      name?: string;
      startDate?: string;
      endDate?: string;
      category?: string;
    }>;
  }>({
    prompt: buildHolidayExtractionPrompt(options?.yearHint),
    frames,
    responseSchema: HOLIDAY_RESPONSE_SCHEMA,
    apiKey: options?.apiKey,
    emptyResultMessage:
      'AI scanner returned an empty calendar result. Try a clearer photo cropped to the dates list.',
    invalidJsonMessage: 'Could not parse structured holiday dates returned by AI.',
  });

  return sanitizeScannedHolidays(
    {
      holidays: parsed.holidays ?? [],
      semesterEndDate: parsed.semesterEndDate ?? null,
    },
    {
      existingHolidays: options?.existingHolidays,
      sourceEngine: 'ai-vision',
    }
  );
}

export async function extractHolidaysFromFile(
  file: File,
  options?: {
    yearHint?: number;
    existingHolidays?: Holiday[];
    onProgress?: (stage: string) => void;
  }
): Promise<ExtractedHolidayCalendarResult> {
  const validation = validateTimetableFile(file);
  if (!validation.valid || !validation.kind) {
    throw new Error(validation.error || 'Unsupported file.');
  }

  if (validation.kind === 'image') {
    options?.onProgress?.('Preparing calendar image...');
    const frame = await prepareImageFileFrameForAi(file);
    options?.onProgress?.('Scanning academic calendar with AI...');
    return extractHolidaysWithAi([frame], {
      yearHint: options?.yearHint,
      existingHolidays: options?.existingHolidays,
    });
  }

  options?.onProgress?.('Reading PDF calendar...');
  const pdfBytes = new Uint8Array(await file.arrayBuffer());

  options?.onProgress?.('Checking digital PDF text on device...');
  const boxes = await extractPositionedTextFromPdf(pdfBytes, 10);
  if (!shouldUseOcrForPdfText(boxes.map((b) => b.text))) {
    options?.onProgress?.('Parsing calendar dates on device...');
    const combinedText = pdfTextBoxesToLines(boxes);
    const localResult = parseHolidaysFromCalendarText(combinedText, {
      yearHint: options?.yearHint,
      existingHolidays: options?.existingHolidays,
      sourceEngine: 'offline-pdf',
    });
    if (localResult.holidays.length > 0) {
      return localResult;
    }
  }

  if (!isAiScanConfigured()) {
    throw new Error(
      'This PDF appears scanned/image-only and AI image scanning is not configured in this build. Please paste calendar text instead.'
    );
  }

  const { frames, warnings } = await rasterizePdfBytesForAi(
    pdfBytes,
    options?.onProgress
  );
  options?.onProgress?.('Analyzing academic calendar PDF with AI...');
  const aiResult = await extractHolidaysWithAi(frames, {
    yearHint: options?.yearHint,
    existingHolidays: options?.existingHolidays,
  });
  aiResult.warnings.push(...warnings);
  return aiResult;
}
