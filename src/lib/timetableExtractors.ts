import { Capacitor, registerPlugin } from '@capacitor/core';
import { extractPositionedTextFromPdf } from './pdfTextExtractor';
import { bytesToBase64 } from './storage';
import { parseTimetableFromBoxes } from './timetableParser';
import {
  extractTimetableWithAi,
  isAiScanConfigured,
  type AiInlineFrame,
} from './aiTimetable';
import type { ExtractedTimetableResult, TextBoxItem } from './timetableTypes';

export const MAX_TIMETABLE_FILE_BYTES = 15 * 1024 * 1024;
const MAX_PDF_PAGES_RENDERED = 10;

interface TimetablePdfPluginInterface {
  renderPdfPages(options: { base64Pdf: string; maxPages?: number }): Promise<{
    totalPages: number;
    renderedPages: number;
    pages: Array<{ base64Jpeg: string }>;
  }>;
}

const TimetablePdfPlugin = registerPlugin<TimetablePdfPluginInterface>('TimetablePdf');

export function shouldUseOcrForPdfText(texts: string[]): boolean {
  const joined = texts.join('').replace(/\s+/g, '');
  return joined.length < 20;
}

export function validateTimetableFile(file: File): {
  valid: boolean;
  kind?: 'image' | 'pdf';
  error?: string;
} {
  if (file.size > MAX_TIMETABLE_FILE_BYTES) {
    return { valid: false, error: 'File exceeds 15 MB limit. Please upload a smaller image or PDF.' };
  }
  const type = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();

  if (type === 'application/pdf' || name.endsWith('.pdf')) {
    return { valid: true, kind: 'pdf' };
  }
  if (
    type === 'image/png' ||
    type === 'image/jpeg' ||
    type === 'image/jpg' ||
    type === 'image/webp' ||
    /\.(png|jpe?g|webp)$/i.test(name)
  ) {
    return { valid: true, kind: 'image' };
  }

  return {
    valid: false,
    error: 'Unsupported file format. Please choose a PNG/JPG/WebP image or PDF timetable.',
  };
}

async function normalizeImageFileToJpegFrame(file: File): Promise<AiInlineFrame> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode image file.'));
      el.src = url;
    });

    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable.');
    ctx.drawImage(img, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.85);
    const commaIdx = dataUrl.indexOf(',');
    return {
      mimeType: 'image/jpeg',
      base64Data: commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function parsePastedTimetableText(
  rawText: string,
  sectionHint?: string
): ExtractedTimetableResult {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

  const boxes: TextBoxItem[] = [];
  lines.forEach((line, rowIdx) => {
    const y = (rowIdx + 1) * 24;
    const cells = line.includes('\t')
      ? line.split('\t')
      : line.includes('|')
        ? line.split('|')
        : line.split(/\s{2,}/);

    if (cells.length >= 2) {
      cells.forEach((cell, colIdx) => {
        const trimmed = cell.trim();
        if (!trimmed) return;
        boxes.push({
          text: trimmed,
          x: colIdx * 140 + 20,
          y,
          width: Math.max(30, trimmed.length * 6),
          height: 14,
          page: 1,
        });
      });
    } else {
      boxes.push({
        text: line,
        x: 20,
        y,
        width: Math.max(40, line.length * 6),
        height: 14,
        page: 1,
      });
    }
  });

  return parseTimetableFromBoxes(boxes, {
    sectionHint,
    sourceEngine: 'offline-ocr',
  });
}

export async function rasterizePdfBytesForAi(
  pdfBytes: Uint8Array,
  onProgress?: (stage: string) => void
): Promise<{ frames: AiInlineFrame[]; warnings: string[] }> {
  const frames: AiInlineFrame[] = [];
  const warnings: string[] = [];

  if (Capacitor.isNativePlatform()) {
    try {
      onProgress?.('Rendering PDF pages on device...');
      const rendered = await TimetablePdfPlugin.renderPdfPages({
        base64Pdf: bytesToBase64(pdfBytes),
        maxPages: MAX_PDF_PAGES_RENDERED,
      });
      if (rendered.totalPages > MAX_PDF_PAGES_RENDERED) {
        warnings.push(`Scanned first ${MAX_PDF_PAGES_RENDERED} of ${rendered.totalPages} PDF pages.`);
      }
      rendered.pages.forEach((p) => {
        frames.push({ mimeType: 'image/jpeg', base64Data: p.base64Jpeg });
      });
    } catch (err) {
      console.warn('Native PdfRenderer fallback to direct PDF upload:', err);
    }
  }

  if (frames.length === 0) {
    frames.push({
      mimeType: 'application/pdf',
      base64Data: bytesToBase64(pdfBytes),
    });
  }

  return { frames, warnings };
}

export async function prepareImageFileFrameForAi(file: File): Promise<AiInlineFrame> {
  return normalizeImageFileToJpegFrame(file);
}

export async function extractTimetableFromFile(
  file: File,
  options: {
    mode?: 'auto' | 'offline' | 'ai';
    sectionHint?: string;
    globalThreshold?: number;
    onProgress?: (stage: string) => void;
  }
): Promise<ExtractedTimetableResult> {
  const validation = validateTimetableFile(file);
  if (!validation.valid || !validation.kind) {
    throw new Error(validation.error || 'Unsupported file.');
  }

  const mode = options.mode ?? 'auto';

  // Images / screenshots -> AI image scan
  if (validation.kind === 'image') {
    if (mode === 'offline') {
      throw new Error(
        'Offline mode supports digital PDFs and pasted text. Upload an image using AI Image Scan.'
      );
    }
    options.onProgress?.('Preparing timetable image...');
    const frame = await prepareImageFileFrameForAi(file);
    options.onProgress?.('Scanning timetable image with AI...');
    return extractTimetableWithAi([frame], {
      sectionHint: options.sectionHint,
      globalThreshold: options.globalThreshold,
    });
  }

  // PDF flow: try offline on-device extraction first when mode is 'auto' or 'offline'
  options.onProgress?.('Reading PDF file...');
  const pdfBytes = new Uint8Array(await file.arrayBuffer());

  if (mode !== 'ai') {
    options.onProgress?.('Checking digital PDF text on device...');
    const boxes = await extractPositionedTextFromPdf(pdfBytes, MAX_PDF_PAGES_RENDERED);
    if (!shouldUseOcrForPdfText(boxes.map((b) => b.text))) {
      options.onProgress?.('Building weekly timetable grid...');
      const localResult = parseTimetableFromBoxes(boxes, {
        sectionHint: options.sectionHint,
        sourceEngine: 'offline-pdf',
      });
      if (localResult.sections.length > 0) {
        return localResult;
      }
    }

    if (mode === 'offline') {
      throw new Error(
        'This PDF appears scanned or uses an unsupported layout. Switch to AI Scan or paste timetable text below.'
      );
    }

    if (!isAiScanConfigured()) {
      throw new Error(
        'This PDF appears scanned/image-only and AI image scanning is not configured in this build. Please paste timetable text below.'
      );
    }
  }

  // Scanned PDF or AI fallback: rasterize natively on Android or upload PDF pages cleanly to AI
  const { frames, warnings } = await rasterizePdfBytesForAi(pdfBytes, options.onProgress);

  options.onProgress?.('Analyzing PDF timetable with AI...');
  const aiResult = await extractTimetableWithAi(frames, {
    sectionHint: options.sectionHint,
    globalThreshold: options.globalThreshold,
  });
  aiResult.warnings.push(...warnings);
  return aiResult;
}
