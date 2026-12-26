import { sanitizeExtractedResult } from './timetableParser';
import type { ExtractedSubjectDraft, ExtractedTimetableResult } from './timetableTypes';
import type { Subject } from './types';
import { hasPrototypePollution, sanitizeName } from './validation';

const BUNK_COMPRESSED_PREFIX = 'BUNK1:';
const BUNK_RAW_PREFIX = 'BUNK0:';
const SHARE_FILE_TYPE = 'bunkcalc-section';
const MAX_SHARE_PAYLOAD_BYTES = 512 * 1024;
const MAX_SHARED_SUBJECTS = 100;
const MAX_SLOTS_PER_SUBJECT = 50;

interface CompactCourseV1 {
  n: string;
  cr: number;
  l?: 1;
  r?: string;
  f?: string;
  cd?: string;
  k: Array<[number, string, string?, string?]>;
}

interface CompactEnvelopeV1 {
  v: 1;
  s?: string;
  c: CompactCourseV1[];
}

interface ShareFileEnvelope {
  version: 1;
  type: typeof SHARE_FILE_TYPE;
  sectionName?: string;
  subjects: Array<{
    name: string;
    code?: string;
    credits: number;
    isLab: boolean;
    room?: string;
    faculty?: string;
    schedule: Array<{ day: number; slot: string; room?: string; faculty?: string }>;
  }>;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(b64url: string): Uint8Array {
  if (!/^[A-Za-z0-9\-_]+$/.test(b64url)) {
    throw new Error('Malformed section share token.');
  }
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/') +
    '==='.slice((b64url.length + 3) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function compressRawDeflate(input: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const copy = new Uint8Array(input.byteLength);
    copy.set(input);
    const stream = new Blob([copy]).stream().pipeThrough(
      new CompressionStream('deflate-raw')
    );
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

async function readStreamWithLimit(
  stream: ReadableStream<Uint8Array>,
  maxBytes: number
): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error('Section share payload exceeds maximum allowed size.');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

async function decompressRawDeflate(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('This device does not support compressed section links.');
  }
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  const stream = new Blob([copy]).stream().pipeThrough(
    new DecompressionStream('deflate-raw')
  );
  return readStreamWithLimit(stream, MAX_SHARE_PAYLOAD_BYTES);
}

function toCompactEnvelope(subjects: Subject[], sectionName?: string): CompactEnvelopeV1 {
  const cleanSection = sectionName ? sanitizeName(sectionName) : '';
  return {
    v: 1,
    ...(cleanSection ? { s: cleanSection } : {}),
    c: subjects.map((sub) => {
      const topRoom = sub.room?.trim() || undefined;
      const topFaculty = sub.faculty?.trim() || undefined;
      return {
        n: sub.name.trim(),
        cr: Math.min(10, Math.max(1, Math.round(sub.credits || 3))),
        ...(sub.isLab ? { l: 1 } : {}),
        ...(topRoom ? { r: topRoom } : {}),
        ...(topFaculty ? { f: topFaculty } : {}),
        ...(sub.code?.trim() ? { cd: sub.code.trim().toUpperCase() } : {}),
        k: (sub.schedule || []).map((sl) => {
          const slRoom = sl.room && sl.room !== topRoom ? sl.room.trim() : undefined;
          const slFac = sl.faculty && sl.faculty !== topFaculty ? sl.faculty.trim() : undefined;
          if (slFac) return [Number(sl.day), sl.slot, slRoom, slFac];
          if (slRoom) return [Number(sl.day), sl.slot, slRoom];
          return [Number(sl.day), sl.slot];
        }),
      };
    }),
  };
}

export async function encodeSectionShareCode(
  subjects: Subject[],
  sectionName?: string
): Promise<string> {
  if (subjects.length === 0) {
    throw new Error('Select at least one subject to share.');
  }
  const envelope = toCompactEnvelope(subjects, sectionName);
  const jsonBytes = new TextEncoder().encode(JSON.stringify(envelope));
  const deflated = await compressRawDeflate(jsonBytes);
  if (deflated && deflated.length < jsonBytes.length) {
    return `${BUNK_COMPRESSED_PREFIX}${bytesToBase64Url(deflated)}`;
  }
  return `${BUNK_RAW_PREFIX}${bytesToBase64Url(jsonBytes)}`;
}

export async function buildSectionShareLink(
  subjects: Subject[],
  sectionName?: string
): Promise<string> {
  const code = await encodeSectionShareCode(subjects, sectionName);
  return `bunkcalc://import?d=${encodeURIComponent(code)}`;
}

export function buildSectionShareFileJson(
  subjects: Subject[],
  sectionName?: string
): string {
  const cleanSection = sectionName ? sanitizeName(sectionName) : '';
  const payload: ShareFileEnvelope = {
    version: 1,
    type: SHARE_FILE_TYPE,
    ...(cleanSection ? { sectionName: cleanSection } : {}),
    subjects: subjects.map((sub) => ({
      name: sub.name.trim(),
      ...(sub.code?.trim() ? { code: sub.code.trim().toUpperCase() } : {}),
      credits: Math.min(10, Math.max(1, Math.round(sub.credits || 3))),
      isLab: Boolean(sub.isLab),
      ...(sub.room?.trim() ? { room: sub.room.trim() } : {}),
      ...(sub.faculty?.trim() ? { faculty: sub.faculty.trim() } : {}),
      schedule: (sub.schedule || []).map((sl) => ({
        day: Number(sl.day),
        slot: sl.slot,
        ...(sl.room?.trim() ? { room: sl.room.trim() } : {}),
        ...(sl.faculty?.trim() ? { faculty: sl.faculty.trim() } : {}),
      })),
    })),
  };
  return JSON.stringify(payload, null, 2);
}

export function isSectionSharePayload(rawInput: string): boolean {
  const trimmed = rawInput.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith(BUNK_COMPRESSED_PREFIX) || trimmed.startsWith(BUNK_RAW_PREFIX)) {
    return true;
  }
  if (/^bunkcalc:\/\/import\b/i.test(trimmed)) return true;
  if (trimmed.includes('BUNK1:') || trimmed.includes('BUNK0:')) return true;
  if (trimmed.startsWith('{') && trimmed.includes(`"${SHARE_FILE_TYPE}"`)) return true;
  return false;
}

function extractShareToken(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (/^https?:\/\//i.test(trimmed) || /^bunkcalc:\/\//i.test(trimmed)) {
    try {
      const normalizedUrl = trimmed.replace(/^bunkcalc:\/\//i, 'https://bunkcalc.local/');
      const parsed = new URL(normalizedUrl);
      const token = parsed.searchParams.get('d') || parsed.searchParams.get('import');
      if (token) return token.trim();
    } catch {
      // fallback below
    }
  }
  const inlineMatch = trimmed.match(/(BUNK[01]:[A-Za-z0-9\-_]+)/);
  if (inlineMatch) return inlineMatch[1];
  return trimmed;
}

function normalizeDrafts(
  sectionName: string,
  subjects: ExtractedSubjectDraft[]
): ExtractedTimetableResult {
  const res = sanitizeExtractedResult({
    sourceEngine: 'section-share',
    rawSectionHintMatched: true,
    warnings: [],
    sections: [{ sectionName: sectionName || 'Shared Timetable', subjects }],
  });

  if (res.sections.length === 0) {
    throw new Error('No valid subjects found in shared section timetable.');
  }
  return res;
}

export async function decodeSectionShareInput(
  rawInput: string
): Promise<ExtractedTimetableResult> {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    throw new Error('Empty section share payload.');
  }
  if (trimmed.length > MAX_SHARE_PAYLOAD_BYTES * 2) {
    throw new Error('Section share payload exceeds maximum allowed size.');
  }

  // Handle .bunkcalc JSON file envelope directly
  if (trimmed.startsWith('{')) {
    let json: Partial<ShareFileEnvelope>;
    try {
      json = JSON.parse(trimmed) as Partial<ShareFileEnvelope>;
    } catch {
      throw new Error('Invalid .bunkcalc timetable file JSON.');
    }
    if (hasPrototypePollution(json)) {
      throw new Error('Unsafe section share payload rejected.');
    }
    if (json.type !== SHARE_FILE_TYPE || !Array.isArray(json.subjects)) {
      throw new Error('Not a valid BunkCalc section share file.');
    }
    if (json.subjects.length > MAX_SHARED_SUBJECTS) {
      throw new Error('Shared timetable exceeds maximum subject count.');
    }
    const drafts: ExtractedSubjectDraft[] = json.subjects.map((sub, idx) => ({
      id: `share-${idx}`,
      name: String(sub.name ?? ''),
      code: typeof sub.code === 'string' ? sub.code : undefined,
      credits: typeof sub.credits === 'number' ? sub.credits : sub.isLab ? 1 : 3,
      isLab: Boolean(sub.isLab),
      room: typeof sub.room === 'string' ? sub.room : undefined,
      faculty: typeof sub.faculty === 'string' ? sub.faculty : undefined,
      schedule: Array.isArray(sub.schedule)
        ? sub.schedule.slice(0, MAX_SLOTS_PER_SUBJECT).map((sl) => ({
            day: Number(sl.day),
            slot: String(sl.slot ?? ''),
            room: typeof sl.room === 'string' ? sl.room : undefined,
            faculty: typeof sl.faculty === 'string' ? sl.faculty : undefined,
          }))
        : [],
      selected: true,
    }));
    return normalizeDrafts(json.sectionName || 'Shared Timetable', drafts);
  }

  const token = extractShareToken(trimmed);
  let jsonBytes: Uint8Array;

  if (token.startsWith(BUNK_COMPRESSED_PREFIX)) {
    const rawBytes = base64UrlToBytes(token.slice(BUNK_COMPRESSED_PREFIX.length));
    jsonBytes = await decompressRawDeflate(rawBytes);
  } else if (token.startsWith(BUNK_RAW_PREFIX)) {
    jsonBytes = base64UrlToBytes(token.slice(BUNK_RAW_PREFIX.length));
    if (jsonBytes.byteLength > MAX_SHARE_PAYLOAD_BYTES) {
      throw new Error('Section share payload exceeds maximum allowed size.');
    }
  } else {
    throw new Error('Unrecognized BunkCalc section share code.');
  }

  let compact: CompactEnvelopeV1;
  try {
    compact = JSON.parse(new TextDecoder().decode(jsonBytes)) as CompactEnvelopeV1;
  } catch {
    throw new Error('Corrupted section timetable data.');
  }

  if (hasPrototypePollution(compact)) {
    throw new Error('Unsafe section share payload rejected.');
  }
  if (compact.v !== 1 || !Array.isArray(compact.c)) {
    throw new Error('Unsupported section share format version.');
  }
  if (compact.c.length > MAX_SHARED_SUBJECTS) {
    throw new Error('Shared timetable exceeds maximum subject count.');
  }

  const drafts: ExtractedSubjectDraft[] = compact.c.map((course, idx) => ({
    id: `share-${idx}`,
    name: String(course.n ?? ''),
    code: course.cd,
    credits: typeof course.cr === 'number' ? course.cr : course.l ? 1 : 3,
    isLab: course.l === 1,
    room: course.r,
    faculty: course.f,
    schedule: Array.isArray(course.k)
      ? course.k.slice(0, MAX_SLOTS_PER_SUBJECT).map((tuple) => ({
          day: Number(tuple[0]),
          slot: String(tuple[1] ?? ''),
          room: tuple[2] ?? course.r,
          faculty: tuple[3] ?? course.f,
        }))
      : [],
    selected: true,
  }));

  return normalizeDrafts(compact.s || 'Shared Timetable', drafts);
}
