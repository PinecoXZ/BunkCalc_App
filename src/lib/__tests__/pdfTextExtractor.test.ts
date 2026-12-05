import { describe, it, expect } from 'vitest';
import { extractPositionedTextFromPdf } from '../pdfTextExtractor';
import { parseTimetableFromBoxes } from '../timetableParser';

async function compressPdfStream(content: string): Promise<Uint8Array> {
  const input = new Blob([new TextEncoder().encode(content)]).stream();
  const compressed = input.pipeThrough(new CompressionStream('deflate'));
  const buf = await new Response(compressed).arrayBuffer();
  return new Uint8Array(buf);
}

function buildSinglePagePdf(compressedStream: Uint8Array): Uint8Array {
  const header = '%PDF-1.4\n';
  const obj1 = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
  const obj2 = '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n';
  const obj3 =
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 4 0 R >>\nendobj\n';
  const streamPrefix = `4 0 obj\n<< /Length ${compressedStream.length} /Filter /FlateDecode >>\nstream\n`;
  const streamSuffix = '\nendstream\nendobj\n%%EOF\n';

  const encoder = new TextEncoder();
  const parts = [
    encoder.encode(header + obj1 + obj2 + obj3 + streamPrefix),
    compressedStream,
    encoder.encode(streamSuffix),
  ];
  const totalLen = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

describe('pdfTextExtractor', () => {
  it('decompresses FlateDecode streams, converts bottom-left PDF coordinates to top-down boxes, and parses timetable', async () => {
    const streamContent = [
      'BT',
      '1 0 0 1 140 760 Tm (09:00-10:00) Tj',
      '1 0 0 1 280 760 Tm (10:00-11:00) Tj',
      '1 0 0 1 20 710 Tm (MON) Tj',
      '1 0 0 1 140 710 Tm [(Data ) -10 (Structures R-304)] TJ',
      '1 0 0 1 280 710 Tm (Operating Systems Lab) Tj',
      'ET',
    ].join('\n');

    const compressed = await compressPdfStream(streamContent);
    const pdfBytes = buildSinglePagePdf(compressed);

    const boxes = await extractPositionedTextFromPdf(pdfBytes);
    expect(boxes.length).toBeGreaterThanOrEqual(5);

    const parsed = parseTimetableFromBoxes(boxes, { sourceEngine: 'offline-pdf' });
    expect(parsed.sections).toHaveLength(1);
    const ds = parsed.sections[0].subjects.find((s) => s.name === 'Data Structures');
    expect(ds).toBeDefined();
    expect(ds!.room).toBe('R-304');
    expect(ds!.schedule[0]).toMatchObject({ day: 1, slot: '09:00' });

    const osLab = parsed.sections[0].subjects.find((s) => s.name === 'Operating Systems Lab');
    expect(osLab).toBeDefined();
    expect(osLab!.isLab).toBe(true);
    expect(osLab!.schedule[0]).toMatchObject({ day: 1, slot: '10:00' });
  });
});
