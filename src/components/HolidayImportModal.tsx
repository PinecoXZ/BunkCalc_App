import React, { useCallback, useEffect, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import {
  AlertTriangle,
  Check,
  Plus,
  Trash,
  X,
} from 'reicon-react';
import { DocumentScanUploadStage } from './DocumentScanUploadStage';
import { suppressAppLockTemporarily } from '../lib/appLockBridge';
import { isAiScanConfigured } from '../lib/aiTimetable';
import { registerBackHandler } from '../lib/backHandler';
import {
  extractHolidaysFromFile,
  parseHolidaysFromCalendarText,
  type ExtractedHolidayCalendarResult,
  type ExtractedHolidayDraft,
  type HolidayCategory,
} from '../lib/holidayScanner';
import type { Holiday } from '../lib/types';
import { isValidISODate, sanitizeName } from '../lib/validation';

interface HolidayImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  existingHolidays: Holiday[];
  currentSemesterEndDate: string;
  onConfirmImport: (
    holidays: Holiday[],
    newSemesterEndDate?: string
  ) => Promise<void> | void;
}

const CATEGORY_STYLE: Record<HolidayCategory, { label: string; cls: string }> = {
  holiday: {
    label: 'Holiday',
    cls: 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10',
  },
  exam: {
    label: 'Exam Break',
    cls: 'text-amber-600 dark:text-amber-400 bg-amber-500/10',
  },
  event: {
    label: 'Event / Fest',
    cls: 'text-purple-600 dark:text-purple-400 bg-purple-500/10',
  },
};

export const HolidayImportModal: React.FC<HolidayImportModalProps> = ({
  isOpen,
  onClose,
  existingHolidays,
  currentSemesterEndDate,
  onConfirmImport,
}) => {
  const [stage, setStage] = useState<'upload' | 'review'>('upload');
  const [yearHint, setYearHint] = useState('');
  const [pastedText, setPastedText] = useState('');
  const [showPasteBox, setShowPasteBox] = useState(false);

  const [isProcessing, setIsProcessing] = useState(false);
  const [progressStage, setProgressStage] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [result, setResult] = useState<ExtractedHolidayCalendarResult | null>(
    null
  );
  const [applySemesterEndDate, setApplySemesterEndDate] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const aiReady = isAiScanConfigured();

  const handleBackOrEscape = useCallback(() => {
    if (isProcessing || isSaving) return true;
    if (stage === 'review') {
      setStage('upload');
      return true;
    }
    onClose();
    return true;
  }, [isProcessing, isSaving, stage, onClose]);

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

  if (!isOpen) return null;

  const parsedYearHint = /^\d{4}$/.test(yearHint.trim())
    ? Number(yearHint.trim())
    : undefined;

  const loadResultIntoReview = (next: ExtractedHolidayCalendarResult) => {
    setResult(next);
    setApplySemesterEndDate(
      Boolean(
        next.detectedSemesterEndDate &&
          next.detectedSemesterEndDate !== currentSemesterEndDate
      )
    );
    setStage('review');
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setErrorMsg(null);
    setIsProcessing(true);
    setProgressStage('Reading calendar file...');

    try {
      const extracted = await extractHolidaysFromFile(file, {
        yearHint: parsedYearHint,
        existingHolidays,
        onProgress: setProgressStage,
      });
      loadResultIntoReview(extracted);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg || 'Failed to scan academic calendar.');
    } finally {
      setIsProcessing(false);
      setProgressStage('');
    }
  };

  const handleParsePasted = () => {
    setErrorMsg(null);
    if (!pastedText.trim()) {
      setErrorMsg('Paste your academic calendar text first.');
      return;
    }
    const parsed = parseHolidaysFromCalendarText(pastedText, {
      yearHint: parsedYearHint,
      existingHolidays,
      sourceEngine: 'offline-ocr',
    });
    if (parsed.holidays.length === 0 && !parsed.detectedSemesterEndDate) {
      setErrorMsg(
        parsed.warnings[0] || 'Could not detect holiday dates in the pasted text.'
      );
      return;
    }
    loadResultIntoReview(parsed);
  };

  const updateDraft = (
    id: string,
    patch: Partial<ExtractedHolidayDraft>
  ) => {
    setResult((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        holidays: prev.holidays.map((h) => (h.id === id ? { ...h, ...patch } : h)),
      };
    });
  };

  const removeDraft = (id: string) => {
    setResult((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        holidays: prev.holidays.filter((h) => h.id !== id),
      };
    });
  };

  const addBlankDraft = () => {
    const todayIso = new Date().toISOString().slice(0, 10);
    setResult((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        holidays: [
          ...prev.holidays,
          {
            id: `manual-${uuidv4()}`,
            name: 'Holiday Break',
            startDate: todayIso,
            endDate: todayIso,
            category: 'holiday',
            selected: true,
            alreadyExists: false,
          },
        ],
      };
    });
  };

  const drafts = result?.holidays ?? [];
  const selectedCount = drafts.filter((h) => h.selected).length;
  const allSelected = drafts.length > 0 && selectedCount === drafts.length;

  const toggleAll = () => {
    setResult((prev) => {
      if (!prev) return prev;
      const target = !allSelected;
      return {
        ...prev,
        holidays: prev.holidays.map((h) => ({ ...h, selected: target })),
      };
    });
  };

  const handleConfirm = async () => {
    const chosen = drafts.filter((h) => h.selected);
    const shouldUpdateEnd =
      applySemesterEndDate &&
      Boolean(result?.detectedSemesterEndDate) &&
      isValidISODate(result?.detectedSemesterEndDate || '');

    if (chosen.length === 0 && !shouldUpdateEnd) {
      setErrorMsg('Select at least one holiday or semester date to import.');
      return;
    }

    const built: Holiday[] = [];
    for (const draft of chosen) {
      const cleanName = sanitizeName(draft.name).slice(0, 60);
      if (!cleanName) {
        setErrorMsg('Each selected holiday must have a valid name.');
        return;
      }
      if (!isValidISODate(draft.startDate) || !isValidISODate(draft.endDate)) {
        setErrorMsg(`Invalid date range for "${cleanName}".`);
        return;
      }
      const start = draft.startDate <= draft.endDate ? draft.startDate : draft.endDate;
      const end = draft.endDate >= draft.startDate ? draft.endDate : draft.startDate;
      built.push({
        id: uuidv4(),
        name: cleanName,
        startDate: start,
        endDate: end,
      });
    }

    setErrorMsg(null);
    setIsSaving(true);
    try {
      await onConfirmImport(
        built,
        shouldUpdateEnd ? result?.detectedSemesterEndDate : undefined
      );
      onClose();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg || 'Failed to save holidays.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="holiday-import-title"
      className="fixed inset-0 z-[70] bg-[var(--neu-bg)] text-slate-900 dark:text-white flex flex-col pt-safe pb-safe animate-in fade-in duration-150"
    >
      {/* Header */}
      <header className="px-5 py-4 border-b border-black/[0.08] dark:border-white/[0.08] bg-[var(--neu-surface)] flex items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <p className="text-[10px] font-black uppercase tracking-widest text-blue-500">
            {stage === 'upload'
              ? 'AI & PDF Auto-Scan'
              : result?.sourceEngine === 'ai-vision'
                ? 'AI Calendar Extract'
                : 'Offline Calendar Parse'}
          </p>
          <h2
            id="holiday-import-title"
            className="text-lg font-black tracking-tight truncate"
          >
            {stage === 'upload'
              ? 'Scan Academic Calendar'
              : 'Review Extracted Holidays'}
          </h2>
        </div>

        <button
          type="button"
          onClick={handleBackOrEscape}
          aria-label="Close academic calendar scanner"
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
              id: 'cal-year-hint',
              label: 'Academic Session Year (Optional)',
              value: yearHint,
              onChange: setYearHint,
              placeholder: `e.g. ${new Date().getFullYear()}`,
              helpText: 'Helps assign accurate dates if your college notice omits the year.',
              maxLength: 4,
              inputMode: 'numeric',
              inputClassName: 'tabular-nums',
            }}
            isProcessing={isProcessing}
            progressText={progressStage || 'Scanning calendar...'}
            processingSubtitle="Extracting holidays, exam breaks & semester end date"
            uploadTitle="Upload Academic Calendar Photo or PDF"
            uploadSubtitle="PNG, JPG, WebP, or PDF up to 15 MB"
            accept="image/png,image/jpeg,image/webp,application/pdf,.pdf"
            onBeforePickFile={() => suppressAppLockTemporarily()}
            onFileChange={handleFileChange}
            offlineBadgeTitle="Digital PDFs"
            aiReady={aiReady}
            aiBadgeReadyText="Notices & scans"
            pasteToggleLabel="Or Paste Calendar Notice Text (Offline)"
            showPasteBox={showPasteBox}
            onTogglePasteBox={() => setShowPasteBox((v) => !v)}
            pastedText={pastedText}
            onPastedTextChange={setPastedText}
            pastePlaceholder={'15 Aug 2026  Independence Day\n12 - 20 Oct 2026  Puja Vacation'}
            pasteButtonLabel="Parse Holiday Dates"
            onParsePasted={handleParsePasted}
          />
        )}

        {stage === 'review' && result && (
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

            {/* Detected Semester End Date Opt-in */}
            {result.detectedSemesterEndDate &&
              result.detectedSemesterEndDate !== currentSemesterEndDate && (
                <button
                  type="button"
                  onClick={() => setApplySemesterEndDate((v) => !v)}
                  className="w-full neu-card rounded-3xl p-4 flex items-center justify-between gap-3 text-left border border-blue-500/20 active:scale-[0.99] cursor-pointer"
                >
                  <div className="min-w-0">
                    <p className="text-[10px] font-black uppercase tracking-widest text-blue-500">
                      Detected Semester End Date
                    </p>
                    <p className="text-xs font-bold mt-0.5 tabular-nums">
                      Update Semester End Date to {result.detectedSemesterEndDate}
                    </p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      Currently set to {currentSemesterEndDate}
                    </p>
                  </div>
                  <div
                    className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${
                      applySemesterEndDate
                        ? 'bg-blue-500 text-white'
                        : 'neu-inset text-transparent'
                    }`}
                  >
                    <Check size={14} weight="Outline" />
                  </div>
                </button>
              )}

            {/* Select All & Add Blank */}
            <div className="flex items-center justify-between gap-2 px-1">
              <button
                type="button"
                onClick={toggleAll}
                className="text-xs font-black text-blue-500 active:scale-[0.98] cursor-pointer tabular-nums"
              >
                {allSelected ? 'Deselect All' : 'Select All'} ({selectedCount}/{drafts.length})
              </button>
              <button
                type="button"
                onClick={addBlankDraft}
                className="neu-btn px-3 py-1.5 rounded-xl text-[11px] font-black text-emerald-600 dark:text-emerald-400 flex items-center gap-1 active:scale-[0.98] cursor-pointer"
              >
                <Plus size={14} weight="Outline" />
                <span>Add Break</span>
              </button>
            </div>

            {/* Editable Holiday Cards */}
            <div className="space-y-3">
              {drafts.map((item) => {
                const badge = CATEGORY_STYLE[item.category];
                return (
                  <div
                    key={item.id}
                    className={`neu-card rounded-3xl p-4 space-y-3 ${
                      !item.selected ? 'opacity-65' : ''
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => updateDraft(item.id, { selected: !item.selected })}
                        aria-label={`Toggle ${item.name}`}
                        className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 cursor-pointer ${
                          item.selected
                            ? 'bg-blue-500 text-white'
                            : 'neu-inset text-transparent'
                        }`}
                      >
                        <Check size={14} weight="Outline" />
                      </button>

                      <input
                        type="text"
                        value={item.name}
                        onChange={(e) => updateDraft(item.id, { name: e.target.value })}
                        placeholder="Holiday or Break Name"
                        maxLength={60}
                        className="neu-input flex-1 rounded-xl px-3 py-2 text-xs font-bold outline-none min-w-0"
                      />

                      <button
                        type="button"
                        onClick={() => removeDraft(item.id)}
                        aria-label={`Remove ${item.name}`}
                        className="neu-btn w-8 h-8 rounded-xl flex items-center justify-center text-rose-500 shrink-0 active:scale-[0.97] cursor-pointer"
                      >
                        <Trash size={14} weight="Outline" />
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5">
                        <span className={`text-[10px] font-black uppercase tracking-wider px-2.5 py-0.5 rounded-full ${badge.cls}`}>
                          {badge.label}
                        </span>
                        {item.alreadyExists && (
                          <span className="text-[10px] font-bold text-slate-500 dark:text-slate-400 neu-inset px-2 py-0.5 rounded-full">
                            Already Added
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                          Start Date
                        </label>
                        <input
                          type="date"
                          value={item.startDate}
                          onChange={(e) => {
                            const nextStart = e.target.value;
                            updateDraft(item.id, {
                              startDate: nextStart,
                              endDate:
                                item.endDate < nextStart ? nextStart : item.endDate,
                            });
                          }}
                          className="neu-input w-full rounded-xl px-3 py-2 text-xs font-bold outline-none tabular-nums"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                          End Date
                        </label>
                        <input
                          type="date"
                          value={item.endDate}
                          onChange={(e) =>
                            updateDraft(item.id, { endDate: e.target.value })
                          }
                          className="neu-input w-full rounded-xl px-3 py-2 text-xs font-bold outline-none tabular-nums"
                        />
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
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
                setErrorMsg(null);
                setStage('upload');
              }}
              className="neu-btn px-4 py-3.5 rounded-2xl text-xs font-black uppercase tracking-wider cursor-pointer active:scale-[0.98]"
            >
              Re-scan
            </button>
            <button
              type="button"
              disabled={
                isSaving ||
                (selectedCount === 0 &&
                  !(applySemesterEndDate && result?.detectedSemesterEndDate))
              }
              onClick={() => void handleConfirm()}
              className="flex-1 neu-btn-primary py-3.5 rounded-2xl text-xs font-black uppercase tracking-wider disabled:opacity-50 active:scale-[0.98] cursor-pointer tabular-nums"
            >
              {isSaving
                ? 'Adding...'
                : `Add ${selectedCount} Holiday${selectedCount === 1 ? '' : 's'}`}
            </button>
          </div>
        </footer>
      )}
    </div>
  );
};

export default HolidayImportModal;
