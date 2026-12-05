export type ExtractionEngine = 'offline-pdf' | 'offline-ocr' | 'ai-vision' | 'section-share';

export interface TextBoxItem {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  page?: number;
}

export interface ExtractedSlotDraft {
  day: number; // 0 (Sun) .. 6 (Sat)
  slot: string; // "HH:MM"
  room?: string;
  faculty?: string;
}

export interface ExtractedSubjectDraft {
  id: string;
  name: string;
  code?: string;
  credits: number;
  isLab: boolean;
  room?: string;
  faculty?: string;
  schedule: ExtractedSlotDraft[];
  selected: boolean;
}

export interface ExtractedSection {
  sectionName: string;
  subjects: ExtractedSubjectDraft[];
}

export interface ExtractedTimetableResult {
  sections: ExtractedSection[];
  rawSectionHintMatched: boolean;
  warnings: string[];
  sourceEngine: ExtractionEngine;
}
