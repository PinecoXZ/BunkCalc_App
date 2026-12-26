import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import {
  AlertTriangle,
  Check,
  Plus,
  Scan,
  Trash,
  X,
} from 'reicon-react';
import { DocumentScanUploadStage } from './DocumentScanUploadStage';
import { suppressAppLockTemporarily } from '../lib/appLockBridge';
import { isAiScanConfigured } from '../lib/aiTimetable';
import { registerBackHandler } from '../lib/backHandler';
import {
  decodeSectionShareInput,
  isSectionSharePayload,
} from '../lib/sectionShare';
import {
  extractTimetableFromFile,
  parsePastedTimetableText,
} from '../lib/timetableExtractors';
import type {
  ExtractedSection,
  ExtractedSubjectDraft,
  ExtractedTimetableResult,
} from '../lib/timetableTypes';
import type { Subject } from '../lib/types';
import { collapseConsecutiveLabSlots } from '../lib/scheduleUtils';
import { TIME_REGEX, sanitizeName } from '../lib/validation';

interface DetectedBarcode {
  rawValue?: string;
}

interface BarcodeDetectorLike {
  detect: (source: ImageBitmapSource) => Promise<DetectedBarcode[]>;
}

type BarcodeDetectorConstructor = new (options?: {
  formats?: string[];
}) => BarcodeDetectorLike;

const getBarcodeDetectorCtor = (): BarcodeDetectorConstructor | null => {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { BarcodeDetector?: BarcodeDetectorConstructor };
  return typeof w.BarcodeDetector === 'function' ? w.BarcodeDetector : null;
};

const tryDecodeQrPayloadFromImageFile = async (
  file: File
): Promise<string | null> => {
  const Ctor = getBarcodeDetectorCtor();
  if (!Ctor || !file.type.startsWith('image/')) return null;

  const detector = new Ctor({ formats: ['qr_code'] });
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    try {
      const codes = await detector.detect(bitmap);
      for (const c of codes) {
        if (c.rawValue && isSectionSharePayload(c.rawValue)) {
          return c.rawValue;
        }
      }
      return null;
    } finally {
      bitmap.close();
    }
  }
  return null;
};

interface TimetableImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingSubjects: Subject[];
  existingRecordsCount: number;
  defaultThreshold: number;
  allowReplaceMode?: boolean;
  initialResult?: ExtractedTimetableResult | null;
  onConfirmImport: (
    subjects: Subject[],
    strategy: 'merge' | 'replace'
  ) => Promise<void> | void;
}

const DAY_OPTIONS = [
  { value: 1, label: 'Mon' },
  { value: 2, label: 'Tue' },
  { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' },
  { value: 6, label: 'Sat' },
  { value: 0, label: 'Sun' },
];

export const TimetableImportModal: React.FC<TimetableImportModalProps> = ({
  isOpen,
  onClose,
  existingSubjects,
  existingRecordsCount,
  defaultThreshold,
  allowReplaceMode = false,
  initialResult = null,
  onConfirmImport,
}) => {
  const [stage, setStage] = useState<'upload' | 'review'>(
    initialResult ? 'review' : 'upload'
  );
  const [sectionHint, setSectionHint] = useState('');
  const [pastedText, setPastedText] = useState('');
  const [showPasteBox, setShowPasteBox] = useState(false);

  const [isProcessing, setIsProcessing] = useState(false);
  const [progressStage, setProgressStage] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [result, setResult] = useState<ExtractedTimetableResult | null>(
    initialResult
  );
  const [activeSectionIdx, setActiveSectionIdx] = useState(0);
  const [strategy, setStrategy] = useState<'merge' | 'replace'>('merge');
  const [confirmReplaceOpen, setConfirmReplaceOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [isCameraScanning, setIsCameraScanning] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const aiReady = isAiScanConfigured();

  const stopCameraScanner = useCallback(() => {
    setIsCameraScanning(false);
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
  }, []);

  const [prevInitialResult, setPrevInitialResult] = useState(initialResult);
  if (initialResult !== prevInitialResult) {
    setPrevInitialResult(initialResult);
    if (initialResult) {
      setResult(initialResult);
      setActiveSectionIdx(0);
      setStage('review');
      setErrorMsg(null);
      setConfirmReplaceOpen(false);
    }
  }

  // Live QR camera viewfinder loop
  useEffect(() => {
    if (!isOpen || !isCameraScanning) return;
    const Ctor = getBarcodeDetectorCtor();
    if (!Ctor || !navigator.mediaDevices?.getUserMedia) {
      return;
    }

    let cancelled = false;
    let timerId: number | null = null;
    const detector = new Ctor({ formats: ['qr_code'] });

    const start = async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        if (cancelled) {
          for (const t of stream.getTracks()) t.stop();
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }

        const tick = async () => {
          if (cancelled || !videoRef.current) return;
          if (videoRef.current.readyState >= 2) {
            try {
              const codes = await detector.detect(videoRef.current);
              const match = codes.find(
                (c) => c.rawValue && isSectionSharePayload(c.rawValue)
              );
              if (match?.rawValue) {
                stopCameraScanner();
                const decoded = await decodeSectionShareInput(match.rawValue);
                if (!cancelled) {
                  setResult(decoded);
                  setActiveSectionIdx(0);
                  setStage('review');
                  setErrorMsg(null);
                }
                return;
              }
            } catch {
              // ignore transient frame read errors
            }
          }
          if (!cancelled) {
            timerId = window.setTimeout(() => {
              void tick();
            }, 250);
          }
        };

        timerId = window.setTimeout(() => {
          void tick();
        }, 250);
      } catch (err: unknown) {
        if (!cancelled) {
          stopCameraScanner();
          const msg = err instanceof Error ? err.message : String(err);
          setErrorMsg(
            msg.toLowerCase().includes('permission') ||
              msg.toLowerCase().includes('denied')
              ? 'Camera permission denied. Allow camera access or pick the QR image file instead.'
              : 'Could not open camera for QR scanning. Pick the QR image file or paste the share link below.'
          );
        }
      }
    };

    void start();

    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      if (streamRef.current) {
        for (const t of streamRef.current.getTracks()) t.stop();
        streamRef.current = null;
      }
    };
  }, [isOpen, isCameraScanning, stopCameraScanner]);

  // Escape & Android hardware Back handler
  const handleBackOrEscape = useCallback(() => {
    if (isProcessing || isSaving) return true;
    if (isCameraScanning) {
      stopCameraScanner();
      return true;
    }
    if (confirmReplaceOpen) {
      setConfirmReplaceOpen(false);
      return true;
    }
    if (stage === 'review' && !initialResult) {
      setStage('upload');
      return true;
    }
    onClose();
    return true;
  }, [
    isProcessing,
    isSaving,
    isCameraScanning,
    stopCameraScanner,
    confirmReplaceOpen,
    stage,
    initialResult,
    onClose,
  ]);

  useEffect(() => {
    if (!isOpen) return;
    const unregister = registerBackHandler(handleBackOrEscape);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleBackOrEscape();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      unregister();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, handleBackOrEscape]);

  const activeSection: ExtractedSection | null = useMemo(() => {
    if (!result || result.sections.length === 0) return null;
    return result.sections[activeSectionIdx] ?? result.sections[0];
  }, [result, activeSectionIdx]);

  const existingMatchKeys = useMemo(() => {
    const names = new Set<string>();
    const codes = new Set<string>();
    for (const s of existingSubjects) {
      names.add(s.name.trim().toLowerCase());
      if (s.code?.trim()) codes.add(s.code.trim().toLowerCase());
    }
    return { names, codes };
  }, [existingSubjects]);

  if (!isOpen) return null;

  const handleOpenCameraScan = () => {
    setErrorMsg(null);
    const Ctor = getBarcodeDetectorCtor();
    if (!Ctor || !navigator.mediaDevices?.getUserMedia) {
      setErrorMsg(
        'Camera QR scanner is unavailable in this view. Upload a QR image or paste the share code/link below.'
      );
      fileInputRef.current?.click();
      return;
    }
    setIsCameraScanning(true);
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setErrorMsg(null);
    setIsProcessing(true);
    setProgressStage('Reading timetable file...');

    try {
      const lowerName = file.name.toLowerCase();
      if (
        lowerName.endsWith('.bunkcalc') ||
        lowerName.endsWith('.json') ||
        file.type === 'application/json'
      ) {
        setProgressStage('Decoding shared section timetable...');
        const rawText = await file.text();
        const decoded = await decodeSectionShareInput(rawText);
        setResult(decoded);
        setActiveSectionIdx(0);
        setStage('review');
        return;
      }

      if (file.type.startsWith('image/')) {
        setProgressStage('Checking image for QR share...');
        const qrRaw = await tryDecodeQrPayloadFromImageFile(file);
        if (qrRaw) {
          setProgressStage('Decoding section QR...');
          const decoded = await decodeSectionShareInput(qrRaw);
          setResult(decoded);
          setActiveSectionIdx(0);
          setStage('review');
          return;
        }
      }

      const extracted = await extractTimetableFromFile(file, {
        mode: 'auto',
        sectionHint,
        globalThreshold: defaultThreshold,
        onProgress: setProgressStage,
      });

      setResult(extracted);
      setActiveSectionIdx(0);
      setStage('review');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg || 'Failed to extract timetable from file.');
    } finally {
      setIsProcessing(false);
      setProgressStage('');
    }
  };

  const handleParsePasted = async () => {
    setErrorMsg(null);
    if (!pastedText.trim()) {
      setErrorMsg('Paste a section share link, code, or timetable text first.');
      return;
    }

    if (isSectionSharePayload(pastedText)) {
      setIsProcessing(true);
      setProgressStage('Decoding section share...');
      try {
        const decoded = await decodeSectionShareInput(pastedText);
        setResult(decoded);
        setActiveSectionIdx(0);
        setStage('review');
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        setErrorMsg(msg || 'Invalid or corrupted section share code.');
      } finally {
        setIsProcessing(false);
        setProgressStage('');
      }
      return;
    }

    const parsed = parsePastedTimetableText(pastedText, sectionHint);
    if (parsed.sections.length === 0) {
      setErrorMsg(
        parsed.warnings[0] ||
          'Could not detect weekday and time columns in pasted text.'
      );
      return;
    }
    setResult(parsed);
    setActiveSectionIdx(0);
    setStage('review');
  };

  const updateActiveSectionSubjects = (
    updater: (subjects: ExtractedSubjectDraft[]) => ExtractedSubjectDraft[]
  ) => {
    setResult((prev) => {
      if (!prev) return prev;
      const idx = prev.sections[activeSectionIdx] ? activeSectionIdx : 0;
      const nextSections = prev.sections.map((sec, sIdx) =>
        sIdx === idx ? { ...sec, subjects: updater(sec.subjects) } : sec
      );
      return { ...prev, sections: nextSections };
    });
  };

  const handleUpdateSubjectField = <K extends keyof ExtractedSubjectDraft>(
    subjId: string,
    field: K,
    value: ExtractedSubjectDraft[K]
  ) => {
    updateActiveSectionSubjects((list) =>
      list.map((s) => (s.id === subjId ? { ...s, [field]: value } : s))
    );
  };

  const handleUpdateSlot = (
    subjId: string,
    slotIdx: number,
    patch: Partial<{ day: number; slot: string }>
  ) => {
    updateActiveSectionSubjects((list) =>
      list.map((s) => {
        if (s.id !== subjId) return s;
        const nextSchedule = s.schedule.map((sl, i) =>
          i === slotIdx ? { ...sl, ...patch } : sl
        );
        return { ...s, schedule: nextSchedule };
      })
    );
  };

  const handleRemoveSlot = (subjId: string, slotIdx: number) => {
    updateActiveSectionSubjects((list) =>
      list.map((s) => {
        if (s.id !== subjId || s.schedule.length <= 1) return s;
        return {
          ...s,
          schedule: s.schedule.filter((_, i) => i !== slotIdx),
        };
      })
    );
  };

  const handleAddSlot = (subjId: string) => {
    updateActiveSectionSubjects((list) =>
      list.map((s) => {
        if (s.id !== subjId) return s;
        const fallbackSlot = s.schedule[0]?.slot || '09:00';
        const usedDays = new Set(s.schedule.map((sl) => sl.day));
        const nextDay =
          DAY_OPTIONS.find((d) => !usedDays.has(d.value))?.value ?? 1;
        return {
          ...s,
          schedule: [
            ...s.schedule,
            { day: nextDay, slot: fallbackSlot, room: s.room, faculty: s.faculty },
          ],
        };
      })
    );
  };

  const selectedCount =
    activeSection?.subjects.filter((s) => s.selected).length ?? 0;

  const commitSelectedSubjects = async (chosenStrategy: 'merge' | 'replace') => {
    if (!activeSection) return;
    const chosen = activeSection.subjects.filter((s) => s.selected);
    if (chosen.length === 0) {
      setErrorMsg('Select at least one subject to import.');
      return;
    }

    const built: Subject[] = [];
    for (const draft of chosen) {
      const cleanName = sanitizeName(draft.name).slice(0, 40).trim();
      if (!cleanName) {
        setErrorMsg('Each selected subject must have a valid name.');
        return;
      }
      const validSlots = draft.schedule.filter(
        (sl) =>
          Number.isInteger(sl.day) &&
          sl.day >= 0 &&
          sl.day <= 6 &&
          TIME_REGEX.test(sl.slot)
      );
      if (validSlots.length === 0) {
        setErrorMsg(`"${cleanName}" needs at least one valid HH:MM class slot.`);
        return;
      }

      const seenSlotKeys = new Set<string>();
      const uniqueSlots = validSlots.filter((sl) => {
        const key = `${sl.day}-${sl.slot}`;
        if (seenSlotKeys.has(key)) return false;
        seenSlotKeys.add(key);
        return true;
      });

      const room = draft.room ? sanitizeName(draft.room) || undefined : undefined;
      const faculty = draft.faculty
        ? sanitizeName(draft.faculty) || undefined
        : undefined;

      built.push({
        id: uuidv4(),
        name: cleanName,
        code: draft.code ? sanitizeName(draft.code).toUpperCase() || undefined : undefined,
        credits: Math.min(10, Math.max(1, Number(draft.credits) || (draft.isLab ? 1 : 3))),
        threshold: defaultThreshold,
        isLab: Boolean(draft.isLab),
        room,
        faculty,
        schedule: uniqueSlots.map((sl) => ({
          day: sl.day,
          slot: sl.slot,
          room: sl.room ? sanitizeName(sl.room) || room : room,
          faculty: sl.faculty ? sanitizeName(sl.faculty) || faculty : faculty,
        })),
        attendedSoFar: 0,
        missedSoFar: 0,
      });
    }

    setErrorMsg(null);
    setIsSaving(true);
    try {
      await onConfirmImport(built, chosenStrategy);
      setConfirmReplaceOpen(false);
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg || 'Failed to save imported timetable.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmClick = () => {
    if (
      allowReplaceMode &&
      strategy === 'replace' &&
      existingSubjects.length > 0 &&
      !confirmReplaceOpen
    ) {
      setConfirmReplaceOpen(true);
      return;
    }
    void commitSelectedSubjects(strategy);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="timetable-import-title"
      className="fixed inset-0 z-[70] bg-[var(--neu-bg)] text-slate-900 dark:text-white flex flex-col pt-safe pb-safe animate-in fade-in duration-150"
    >
      {/* Header */}
      <header className="px-5 py-4 border-b border-black/[0.08] dark:border-white/[0.08] bg-[var(--neu-surface)] flex items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <p className="text-[10px] font-black uppercase tracking-widest text-blue-500">
            {stage === 'upload'
              ? 'AI, PDF & QR Import'
              : result?.sourceEngine === 'section-share'
                ? 'Classmate Share (Offline)'
                : 'Review & Confirm'}
          </p>
          <h2
            id="timetable-import-title"
            className="text-lg font-black tracking-tight truncate"
          >
            {stage === 'upload' ? 'Import Timetable' : 'Check Extracted Subjects'}
          </h2>
        </div>

        <button
          type="button"
          onClick={handleBackOrEscape}
          aria-label="Close timetable import"
          className="neu-btn w-10 h-10 rounded-2xl flex items-center justify-center text-slate-600 dark:text-slate-300 active:scale-[0.97] transition-transform cursor-pointer shrink-0"
        >
          <X size={20} weight="Outline" />
        </button>
      </header>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-5 space-y-5 max-w-2xl w-full mx-auto">
        {errorMsg && (
          <div className="neu-card border border-rose-500/30 bg-rose-500/5 rounded-2xl p-4 flex items-start gap-3">
            <AlertTriangle size={20} weight="Filled" className="text-rose-500 shrink-0 mt-0.5" />
            <p className="text-xs font-bold text-rose-600 dark:text-rose-400 leading-relaxed">
              {errorMsg}
            </p>
          </div>
        )}

        {stage === 'upload' && (
          <DocumentScanUploadStage
            hint={{
              id: 'tt-section-hint',
              label: 'Class Section / Batch (Optional)',
              value: sectionHint,
              onChange: setSectionHint,
              placeholder: 'e.g. CSE-2, Section B, Batch A1',
              helpText: 'If your PDF or photo lists multiple sections, enter yours here to filter automatically.',
              maxLength: 30,
            }}
            isProcessing={isProcessing}
            progressText={progressStage || 'Scanning timetable...'}
            processingSubtitle="Extracting subjects, times, and weekly slots"
            uploadTitle="Upload Timetable, PDF or .bunkcalc"
            uploadSubtitle="PNG, JPG, WebP, PDF, or .bunkcalc share file"
            accept="image/png,image/jpeg,image/webp,application/pdf,.pdf,.bunkcalc,.json,application/json"
            fileInputRef={fileInputRef}
            onBeforePickFile={() => suppressAppLockTemporarily()}
            onFileChange={handleFileChange}
            extraAction={(
              <button
                type="button"
                onClick={handleOpenCameraScan}
                className="w-full neu-btn py-3.5 px-4 rounded-2xl text-xs font-black flex items-center justify-center gap-2 text-emerald-600 dark:text-emerald-400 active:scale-[0.98] cursor-pointer"
              >
                <Scan size={18} weight="Outline" />
                <span>Scan Classmate QR Code (Offline)</span>
              </button>
            )}
            offlineBadgeTitle="PDF, QR & Share File"
            aiReady={aiReady}
            aiBadgeReadyText="Photos & scans"
            pasteToggleLabel="Or Paste Share Link / Timetable Text"
            showPasteBox={showPasteBox}
            onTogglePasteBox={() => setShowPasteBox((v) => !v)}
            pastedText={pastedText}
            onPastedTextChange={setPastedText}
            pastePlaceholder="Paste bunkcalc://import?d=... , BUNK1:... code, or table text"
            pasteButtonLabel="Decode / Parse Schedule"
            onParsePasted={() => void handleParsePasted()}
          />
        )}

        {stage === 'review' && result && activeSection && (
          <>
            {result.warnings.length > 0 && (
              <div className="neu-card border border-amber-500/30 bg-amber-500/5 rounded-2xl p-4 space-y-1">
                {result.warnings.map((w, idx) => (
                  <p
                    key={idx}
                    className="text-xs font-semibold text-amber-600 dark:text-amber-400 leading-relaxed"
                  >
                    {w}
                  </p>
                ))}
              </div>
            )}

            {/* Detected Section Switcher */}
            {result.sections.length > 1 && (
              <div className="neu-card rounded-3xl p-4 space-y-2.5">
                <span className="block text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">
                  Detected Sections — Pick Yours
                </span>
                <div className="flex flex-wrap gap-2">
                  {result.sections.map((sec, idx) => (
                    <button
                      key={`${sec.sectionName}-${idx}`}
                      type="button"
                      onClick={() => setActiveSectionIdx(idx)}
                      className={`px-3.5 py-2 rounded-xl text-xs font-black transition-all active:scale-[0.98] cursor-pointer ${
                        idx === activeSectionIdx
                          ? 'neu-btn-primary text-white'
                          : 'neu-btn text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {sec.sectionName} ({sec.subjects.length})
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Existing Enrollment Merge vs Replace Strategy */}
            {existingSubjects.length > 0 && allowReplaceMode && (
              <div className="neu-card rounded-3xl p-4 space-y-3">
                <span className="block text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">
                  Import Strategy
                </span>
                <div className="grid grid-cols-2 gap-2 p-1.5 neu-inset rounded-2xl">
                  <button
                    type="button"
                    onClick={() => {
                      setStrategy('merge');
                      setConfirmReplaceOpen(false);
                    }}
                    className={`py-2 px-3 rounded-xl text-[11px] font-black uppercase tracking-wider cursor-pointer ${
                      strategy === 'merge'
                        ? 'neu-btn bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    Merge Slots
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setStrategy('replace');
                      setConfirmReplaceOpen(false);
                    }}
                    className={`py-2 px-3 rounded-xl text-[11px] font-black uppercase tracking-wider cursor-pointer ${
                      strategy === 'replace'
                        ? 'neu-btn bg-white dark:bg-slate-800 text-rose-500'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    Replace All
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  {strategy === 'merge'
                    ? 'Matches existing subjects by name to add newly scanned time slots without touching attendance logs.'
                    : 'Replaces your entire current subject list and clears existing attendance logs.'}
                </p>
              </div>
            )}

            {/* Subject Draft Cards */}
            <div className="space-y-4">
              {activeSection.subjects.map((subj) => {
                const isMergeMatch =
                  strategy === 'merge' &&
                  existingSubjects.length > 0 &&
                  (existingMatchKeys.names.has(subj.name.trim().toLowerCase()) ||
                    (subj.code
                      ? existingMatchKeys.codes.has(subj.code.trim().toLowerCase())
                      : false));

                return (
                  <div
                    key={subj.id}
                    className={`neu-card rounded-3xl p-4.5 space-y-3.5 transition-opacity ${
                      subj.selected ? '' : 'opacity-60'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={subj.selected}
                        aria-label={`Include ${subj.name}`}
                        onClick={() =>
                          handleUpdateSubjectField(subj.id, 'selected', !subj.selected)
                        }
                        className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 cursor-pointer transition-colors ${
                          subj.selected
                            ? 'neu-btn-primary text-white'
                            : 'neu-inset text-transparent'
                        }`}
                      >
                        <Check size={16} weight="Filled" />
                      </button>

                      <input
                        type="text"
                        value={subj.name}
                        aria-label="Subject name"
                        maxLength={40}
                        onChange={(e) =>
                          handleUpdateSubjectField(subj.id, 'name', e.target.value)
                        }
                        className="neu-input flex-1 rounded-xl px-3 py-2 text-sm font-black outline-none"
                      />

                      {existingSubjects.length > 0 && strategy === 'merge' && (
                        <span
                          className={`text-[9px] font-black uppercase px-2 py-1 rounded-lg shrink-0 ${
                            isMergeMatch
                              ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
                              : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {isMergeMatch ? 'Merges' : 'New'}
                        </span>
                      )}
                    </div>

                    {/* Metadata Row */}
                    <div className="grid grid-cols-4 gap-2">
                      <div>
                        <label
                          htmlFor={`import-credits-${subj.id}`}
                          className="block text-[9px] font-bold uppercase text-slate-400 mb-1"
                        >
                          Credits
                        </label>
                        <input
                          id={`import-credits-${subj.id}`}
                          type="number"
                          min={1}
                          max={10}
                          value={subj.credits}
                          onChange={(e) =>
                            handleUpdateSubjectField(
                              subj.id,
                              'credits',
                              Math.min(10, Math.max(1, Number(e.target.value) || 1))
                            )
                          }
                          className="neu-input w-full rounded-xl px-2.5 py-1.5 text-xs font-bold tabular-nums outline-none"
                        />
                      </div>

                      <div>
                        <span
                          id={`import-type-label-${subj.id}`}
                          className="block text-[9px] font-bold uppercase text-slate-400 mb-1"
                        >
                          Type
                        </span>
                        <button
                          type="button"
                          aria-labelledby={`import-type-label-${subj.id}`}
                          aria-pressed={Boolean(subj.isLab)}
                          onClick={() => {
                            const nextIsLab = !subj.isLab;
                            updateActiveSectionSubjects((list) =>
                              list.map((item) => {
                                if (item.id !== subj.id) return item;
                                const { schedule } = collapseConsecutiveLabSlots(
                                  item.schedule,
                                  nextIsLab
                                );
                                return { ...item, isLab: nextIsLab, schedule };
                              })
                            );
                          }}
                          className={`w-full rounded-xl px-2 py-1.5 text-xs font-black cursor-pointer ${
                            subj.isLab
                              ? 'bg-purple-500/15 text-purple-600 dark:text-purple-400 neu-inset'
                              : 'neu-btn text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {subj.isLab ? 'Lab 2h' : 'Theory'}
                        </button>
                      </div>

                      <div>
                        <label
                          htmlFor={`import-room-${subj.id}`}
                          className="block text-[9px] font-bold uppercase text-slate-400 mb-1"
                        >
                          Room
                        </label>
                        <input
                          id={`import-room-${subj.id}`}
                          type="text"
                          value={subj.room ?? ''}
                          placeholder="Room"
                          maxLength={25}
                          onChange={(e) =>
                            handleUpdateSubjectField(subj.id, 'room', e.target.value)
                          }
                          className="neu-input w-full rounded-xl px-2.5 py-1.5 text-xs font-bold outline-none"
                        />
                      </div>

                      <div>
                        <label
                          htmlFor={`import-faculty-${subj.id}`}
                          className="block text-[9px] font-bold uppercase text-slate-400 mb-1"
                        >
                          Faculty
                        </label>
                        <input
                          id={`import-faculty-${subj.id}`}
                          type="text"
                          value={subj.faculty ?? ''}
                          placeholder="Prof."
                          maxLength={30}
                          onChange={(e) =>
                            handleUpdateSubjectField(subj.id, 'faculty', e.target.value)
                          }
                          className="neu-input w-full rounded-xl px-2.5 py-1.5 text-xs font-bold outline-none"
                        />
                      </div>
                    </div>

                    {/* Weekly Schedule Slots */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 dark:text-slate-400 tabular-nums">
                          Weekly Slots ({subj.schedule.length})
                        </span>
                        <button
                          type="button"
                          onClick={() => handleAddSlot(subj.id)}
                          className="text-[10px] font-black uppercase text-blue-600 dark:text-blue-400 flex items-center gap-1 cursor-pointer"
                        >
                          <Plus size={14} weight="Outline" />
                          <span>Add Slot</span>
                        </button>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        {subj.schedule.map((sl, slotIdx) => (
                          <div
                            key={slotIdx}
                            className="neu-inset rounded-xl px-2.5 py-1.5 flex items-center gap-1.5"
                          >
                            <select
                              aria-label="Class weekday"
                              value={sl.day}
                              onChange={(e) =>
                                handleUpdateSlot(subj.id, slotIdx, {
                                  day: Number(e.target.value),
                                })
                              }
                              className="bg-transparent text-xs font-black outline-none cursor-pointer"
                            >
                              {DAY_OPTIONS.map((d) => (
                                <option
                                  key={d.value}
                                  value={d.value}
                                  className="bg-slate-50 dark:bg-slate-900"
                                >
                                  {d.label}
                                </option>
                              ))}
                            </select>

                            <input
                              type="time"
                              aria-label="Class start time"
                              value={sl.slot}
                              onChange={(e) => {
                                if (TIME_REGEX.test(e.target.value)) {
                                  handleUpdateSlot(subj.id, slotIdx, {
                                    slot: e.target.value,
                                  });
                                }
                              }}
                              className="bg-transparent text-xs font-bold tabular-nums outline-none"
                            />

                            {subj.schedule.length > 1 && (
                              <button
                                type="button"
                                aria-label="Remove slot"
                                onClick={() => handleRemoveSlot(subj.id, slotIdx)}
                                className="text-rose-500 hover:opacity-80 p-0.5 cursor-pointer"
                              >
                                <Trash size={14} weight="Outline" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {confirmReplaceOpen && (
              <div className="neu-card border border-rose-500/40 bg-rose-500/5 rounded-3xl p-5 space-y-3">
                <p className="text-sm font-black text-rose-600 dark:text-rose-400">
                  Replace Existing Timetable & Clear Logs?
                </p>
                <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                  This removes all {existingSubjects.length} current subjects and clears{' '}
                  {existingRecordsCount} attendance log(s) so no orphaned history remains.
                  Archive your current semester first in Settings -&gt; Data if you want to keep it.
                </p>
                <div className="flex gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => setConfirmReplaceOpen(false)}
                    className="flex-1 neu-btn py-2.5 rounded-xl text-xs font-black uppercase cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={() => void commitSelectedSubjects('replace')}
                    className="flex-1 bg-rose-600 text-white py-2.5 rounded-xl text-xs font-black uppercase active:scale-[0.98] cursor-pointer disabled:opacity-50"
                  >
                    {isSaving ? 'Replacing...' : 'Confirm Replace'}
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Footer Actions on Review Stage */}
      {stage === 'review' && (
        <footer className="px-5 py-4 border-t border-black/[0.08] dark:border-white/[0.08] bg-[var(--neu-surface)] shrink-0">
          <div className="max-w-2xl mx-auto flex gap-3">
            <button
              type="button"
              disabled={isSaving}
              onClick={() => {
                setConfirmReplaceOpen(false);
                setStage('upload');
              }}
              className="neu-btn px-4 py-3.5 rounded-2xl text-xs font-black uppercase tracking-wider cursor-pointer active:scale-[0.98]"
            >
              Re-scan
            </button>
            <button
              type="button"
              disabled={isSaving || selectedCount === 0}
              onClick={handleConfirmClick}
              className="flex-1 neu-btn-primary py-3.5 rounded-2xl text-xs font-black uppercase tracking-wider disabled:opacity-50 active:scale-[0.98] cursor-pointer tabular-nums"
            >
              {isSaving
                ? 'Importing...'
                : `Import ${selectedCount} Subject${selectedCount === 1 ? '' : 's'}`}
            </button>
          </div>
        </footer>
      )}

      {/* Live QR Camera Viewfinder Overlay */}
      {isCameraScanning && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Scan Section QR Code"
          className="fixed inset-0 z-[80] bg-black text-white flex flex-col justify-between pt-safe pb-safe"
        >
          <div className="px-5 py-4 flex items-center justify-between bg-black/60 backdrop-blur-sm">
            <div>
              <p className="text-[10px] font-black uppercase tracking-widest text-emerald-400">
                Offline QR Scanner
              </p>
              <p className="text-sm font-black">Point at classmate&apos;s QR code</p>
            </div>
            <button
              type="button"
              onClick={stopCameraScanner}
              aria-label="Close camera scanner"
              className="w-10 h-10 rounded-2xl bg-white/10 flex items-center justify-center active:scale-[0.97] cursor-pointer"
            >
              <X size={20} weight="Outline" />
            </button>
          </div>

          <div className="relative flex-1 flex items-center justify-center overflow-hidden">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className="w-full h-full object-cover"
            />
            <div className="pointer-events-none w-64 h-64 rounded-3xl border-2 border-emerald-400/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]" />
          </div>

          <div className="p-5 bg-black/70 backdrop-blur-sm flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => {
                stopCameraScanner();
                suppressAppLockTemporarily();
                fileInputRef.current?.click();
              }}
              className="flex-1 py-3 rounded-2xl bg-white/10 text-xs font-black uppercase tracking-wider active:scale-[0.98] cursor-pointer"
            >
              Pick QR Photo Instead
            </button>
            <button
              type="button"
              onClick={stopCameraScanner}
              className="py-3 px-5 rounded-2xl bg-white text-slate-900 text-xs font-black uppercase tracking-wider active:scale-[0.98] cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default TimetableImportModal;
