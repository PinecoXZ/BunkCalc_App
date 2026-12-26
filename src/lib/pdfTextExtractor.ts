import type { TextBoxItem } from './timetableTypes';

interface PdfObjectEntry {
  header: string;
  body: string;
  streamBytes?: Uint8Array;
}

const LATIN1_DECODER = new TextDecoder('latin1');
const UTF16BE_DECODER = new TextDecoder('utf-16be');

function findSequence(
  haystack: Uint8Array,
  needle: Uint8Array,
  fromIndex = 0
): number {
  outer: for (let i = fromIndex; i <= haystack.length - needle.length; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (haystack[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

const MAX_INFLATED_STREAM_BYTES = 8 * 1024 * 1024;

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
        throw new Error('PDF stream exceeds maximum allowed size.');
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

async function inflateStreamBytes(
  compressed: Uint8Array,
  header: string
): Promise<Uint8Array> {
  if (!/\/FlateDecode\b/.test(header)) {
    return compressed;
  }
  if (typeof DecompressionStream === 'undefined') {
    return compressed;
  }

  for (const format of ['deflate', 'deflate-raw'] as const) {
    try {
      const copy = new Uint8Array(compressed.byteLength);
      copy.set(compressed);
      const stream = new Blob([copy]).stream().pipeThrough(
        new DecompressionStream(format)
      );
      return await readStreamWithLimit(stream, MAX_INFLATED_STREAM_BYTES);
    } catch (err) {
      if (err instanceof Error && err.message.includes('exceeds maximum allowed size')) {
        throw err;
      }
      // Try alternate stream framing
    }
  }

  return compressed;
}

function parsePdfObjects(pdfBytes: Uint8Array): Map<number, PdfObjectEntry> {
  const raw = LATIN1_DECODER.decode(pdfBytes);
  const objects = new Map<number, PdfObjectEntry>();
  const objRegex = /(\d+)\s+\d+\s+obj\b/g;
  const streamToken = new TextEncoder().encode('stream');
  const endstreamToken = new TextEncoder().encode('endstream');

  let match: RegExpExecArray | null;
  while ((match = objRegex.exec(raw)) !== null) {
    const objId = Number(match[1]);
    const bodyStart = match.index + match[0].length;
    const endObjIdx = raw.indexOf('endobj', bodyStart);
    if (endObjIdx === -1) continue;

    const bodySlice = raw.slice(bodyStart, endObjIdx);
    const streamRelIdx = bodySlice.search(/\bstream\r?\n/);
    if (streamRelIdx !== -1) {
      const header = bodySlice.slice(0, streamRelIdx);
      const streamKeywordAbs = findSequence(
        pdfBytes,
        streamToken,
        bodyStart + streamRelIdx
      );
      if (streamKeywordAbs !== -1) {
        let dataStart = streamKeywordAbs + streamToken.length;
        if (pdfBytes[dataStart] === 0x0d && pdfBytes[dataStart + 1] === 0x0a) {
          dataStart += 2;
        } else if (pdfBytes[dataStart] === 0x0a || pdfBytes[dataStart] === 0x0d) {
          dataStart += 1;
        }
        const dataEnd = findSequence(pdfBytes, endstreamToken, dataStart);
        if (dataEnd !== -1 && dataEnd >= dataStart) {
          let trimmedEnd = dataEnd;
          if (trimmedEnd > dataStart && pdfBytes[trimmedEnd - 1] === 0x0a) trimmedEnd--;
          if (trimmedEnd > dataStart && pdfBytes[trimmedEnd - 1] === 0x0d) trimmedEnd--;
          objects.set(objId, {
            header,
            body: bodySlice,
            streamBytes: pdfBytes.subarray(dataStart, trimmedEnd),
          });
          objRegex.lastIndex = endObjIdx + 6;
          continue;
        }
      }
    }

    objects.set(objId, { header: bodySlice, body: bodySlice });
    objRegex.lastIndex = endObjIdx + 6;
  }

  return objects;
}

function collectPageSpecs(
  objects: Map<number, PdfObjectEntry>
): Array<{ contentIds: number[]; mediaBoxHeight: number }> {
  const pages: Array<{ contentIds: number[]; mediaBoxHeight: number }> = [];

  for (const [, entry] of Array.from(objects.entries()).sort((a, b) => a[0] - b[0])) {
    if (!/\/Type\s*\/Page\b/.test(entry.header) || /\/Type\s*\/Pages\b/.test(entry.header)) {
      continue;
    }

    let mediaBoxHeight = 792;
    const boxMatch = entry.header.match(
      /\/MediaBox\s*\[\s*[-\d.]+\s+[-\d.]+\s+[-\d.]+\s+([-\d.]+)\s*\]/
    );
    if (boxMatch) {
      const h = Number(boxMatch[1]);
      if (Number.isFinite(h) && h > 0) mediaBoxHeight = h;
    }

    const contentIds: number[] = [];
    const arrayMatch = entry.header.match(/\/Contents\s*\[([^\]]+)\]/);
    if (arrayMatch) {
      const refs = arrayMatch[1].matchAll(/(\d+)\s+\d+\s+R/g);
      for (const r of refs) contentIds.push(Number(r[1]));
    } else {
      const singleMatch = entry.header.match(/\/Contents\s+(\d+)\s+\d+\s+R/);
      if (singleMatch) contentIds.push(Number(singleMatch[1]));
    }

    if (contentIds.length > 0) {
      pages.push({ contentIds, mediaBoxHeight });
    }
  }

  return pages;
}

function decodePdfLiteralString(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    i++;
    if (i >= raw.length) break;
    const next = raw[i];
    if (next === 'n') out += '\n';
    else if (next === 'r') out += '\r';
    else if (next === 't') out += '\t';
    else if (next === 'b') out += '\b';
    else if (next === 'f') out += '\f';
    else if (/[0-7]/.test(next)) {
      const oct = raw.slice(i, i + 3).match(/^[0-7]{1,3}/)?.[0] ?? next;
      i += oct.length - 1;
      out += String.fromCharCode(parseInt(oct, 8));
    } else if (next === '\r' || next === '\n') {
      if (next === '\r' && raw[i + 1] === '\n') i++;
    } else {
      out += next;
    }
  }
  return out;
}

function decodePdfHexString(hex: string): string {
  const clean = hex.replace(/\s+/g, '');
  if (!clean) return '';
  const padded = clean.length % 2 === 1 ? `${clean}0` : clean;
  const bytes = new Uint8Array(padded.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(padded.slice(i * 2, i * 2 + 2), 16);
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return UTF16BE_DECODER.decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes.length % 2 === 0 && bytes[0] === 0x00) {
    return UTF16BE_DECODER.decode(bytes);
  }
  return LATIN1_DECODER.decode(bytes);
}

function extractTextFromOperandBlock(operandsRaw: string): string {
  const parts: string[] = [];
  let i = 0;
  while (i < operandsRaw.length) {
    const ch = operandsRaw[i];
    if (ch === '(') {
      let depth = 1;
      let start = i + 1;
      i++;
      while (i < operandsRaw.length && depth > 0) {
        if (operandsRaw[i] === '\\') {
          i += 2;
          continue;
        }
        if (operandsRaw[i] === '(') depth++;
        else if (operandsRaw[i] === ')') depth--;
        if (depth > 0) i++;
      }
      parts.push(decodePdfLiteralString(operandsRaw.slice(start, i)));
      start = i;
      i = start + 1;
    } else if (ch === '<' && operandsRaw[i + 1] !== '<') {
      const end = operandsRaw.indexOf('>', i + 1);
      if (end === -1) break;
      parts.push(decodePdfHexString(operandsRaw.slice(i + 1, end)));
      i = end + 1;
    } else {
      i++;
    }
  }
  return parts.join('');
}

function parseContentStreamToBoxes(
  streamText: string,
  pageNumber: number,
  mediaBoxHeight: number
): TextBoxItem[] {
  const boxes: TextBoxItem[] = [];
  const btRegex = /\bBT\b([\s\S]*?)\bET\b/g;

  let block: RegExpExecArray | null;
  while ((block = btRegex.exec(streamText)) !== null) {
    const body = block[1];
    let x = 0;
    let y = 0;
    let leading = 14;
    let fontSize = 11;

    const lines = body
      .replace(/\s+(Tm|Td|TD|Tf|TL|T\*|Tj|TJ|'|")\b/g, ' $1\n')
      .split('\n');

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;

      const tfMatch = line.match(/\s(\d+(?:\.\d+)?)\s+Tf$/);
      if (tfMatch) {
        fontSize = Math.max(6, Number(tfMatch[1]) || 11);
        continue;
      }

      const tlMatch = line.match(/^(-?\d+(?:\.\d+)?)\s+TL$/);
      if (tlMatch) {
        leading = Math.abs(Number(tlMatch[1])) || 14;
        continue;
      }

      const tmMatch = line.match(
        /(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+Tm$/
      );
      if (tmMatch) {
        x = Number(tmMatch[5]);
        y = Number(tmMatch[6]);
        continue;
      }

      const tdMatch = line.match(/(-?\d+(?:\.\d+)?)\s+(-?\d+(?:\.\d+)?)\s+(Td|TD)$/);
      if (tdMatch) {
        const tx = Number(tdMatch[1]);
        const ty = Number(tdMatch[2]);
        x += tx;
        y += ty;
        if (tdMatch[3] === 'TD') leading = Math.abs(ty) || leading;
        continue;
      }

      if (line === 'T*') {
        y -= leading;
        continue;
      }

      const textOpMatch = line.match(/^([\s\S]*)\s+(Tj|TJ|'|")$/);
      if (textOpMatch) {
        if (textOpMatch[2] === "'" || textOpMatch[2] === '"') {
          y -= leading;
        }
        const extracted = extractTextFromOperandBlock(textOpMatch[1]).trim();
        if (extracted) {
          const topY = Math.max(0, mediaBoxHeight - y);
          boxes.push({
            text: extracted,
            x,
            y: topY,
            width: Math.max(fontSize, extracted.length * (fontSize * 0.52)),
            height: fontSize,
            page: pageNumber,
          });
        }
      }
    }
  }

  return boxes;
}

export async function extractPositionedTextFromPdf(
  pdfBytes: Uint8Array,
  maxPages = 10
): Promise<TextBoxItem[]> {
  const objects = parsePdfObjects(pdfBytes);
  const pageSpecs = collectPageSpecs(objects);
  const allBoxes: TextBoxItem[] = [];

  if (pageSpecs.length === 0) {
    // Fallback: scan all stream objects in document order
    let fallbackIndex = 1;
    for (const [, entry] of Array.from(objects.entries()).sort((a, b) => a[0] - b[0])) {
      if (!entry.streamBytes) continue;
      const inflated = await inflateStreamBytes(entry.streamBytes, entry.header);
      const streamText = LATIN1_DECODER.decode(inflated);
      if (streamText.includes('BT') && (streamText.includes('Tj') || streamText.includes('TJ'))) {
        allBoxes.push(...parseContentStreamToBoxes(streamText, fallbackIndex, 792));
      }
      fallbackIndex++;
    }
    return allBoxes;
  }

  const pageCount = Math.min(maxPages, pageSpecs.length);
  for (let p = 0; p < pageCount; p++) {
    const spec = pageSpecs[p];
    for (const cid of spec.contentIds) {
      const obj = objects.get(cid);
      if (!obj?.streamBytes) continue;
      const inflated = await inflateStreamBytes(obj.streamBytes, obj.header);
      const streamText = LATIN1_DECODER.decode(inflated);
      allBoxes.push(...parseContentStreamToBoxes(streamText, p + 1, spec.mediaBoxHeight));
    }
  }

  return allBoxes;
}
