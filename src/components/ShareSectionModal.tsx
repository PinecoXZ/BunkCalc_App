import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  DocumentCopy,
  Download,
  Qr,
  Share,
  X,
} from 'reicon-react';
import { registerBackHandler } from '../lib/backHandler';
import { suppressAppLockTemporarily } from '../lib/appLockBridge';
import {
  encodeQrMatrix,
  qrMatrixToPngBase64,
  qrMatrixToSvgDataUri,
  type QrMatrix,
} from '../lib/qrEncoder';
import {
  buildSectionShareFileJson,
  buildSectionShareLink,
  encodeSectionShareCode,
} from '../lib/sectionShare';
import { shareOrDownloadFile, toBase64 } from '../lib/storage';
import type { Subject } from '../lib/types';

interface ShareSectionModalProps {
  isOpen: boolean;
  onClose: () => void;
  subjects: Subject[];
  initialSectionName?: string;
  onShowNotice?: (notice: {
    title: string;
    message: string;
    type?: 'error' | 'alert' | 'success';
  }) => void;
}

export const ShareSectionModal: React.FC<ShareSectionModalProps> = ({
  isOpen,
  onClose,
  subjects,
  initialSectionName = '',
  onShowNotice,
}) => {
  const [sectionName, setSectionName] = useState(initialSectionName);
  const [excludedIds, setExcludedIds] = useState<Set<string>>(() => new Set());
  const [shareCode, setShareCode] = useState('');
  const [shareLink, setShareLink] = useState('');
  const [qrMatrix, setQrMatrix] = useState<QrMatrix | null>(null);
  const [qrSvgUri, setQrSvgUri] = useState<string | null>(null);
  const [qrTooLargeError, setQrTooLargeError] = useState<string | null>(null);
  const [copiedMode, setCopiedMode] = useState<'link' | 'code' | null>(null);
  const [isExporting, setIsExporting] = useState<'file' | 'qr' | null>(null);

  const handleClose = useCallback(() => {
    if (isExporting) return;
    onClose();
  }, [isExporting, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const unregister = registerBackHandler(() => {
      handleClose();
      return true;
    });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handleClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      unregister();
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [isOpen, handleClose]);

  const chosenSubjects = useMemo(
    () => subjects.filter((s) => !excludedIds.has(s.id)),
    [subjects, excludedIds]
  );

  // Re-encode share link & QR matrix when chosen subjects or section label change
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;

    const buildShare = async () => {
      if (chosenSubjects.length === 0) {
        setShareCode('');
        setShareLink('');
        setQrMatrix(null);
        setQrSvgUri(null);
        setQrTooLargeError('Select at least one subject to generate a share QR.');
        return;
      }

      try {
        const cleanLabel = sectionName.trim() || undefined;
        const [code, link] = await Promise.all([
          encodeSectionShareCode(chosenSubjects, cleanLabel),
          buildSectionShareLink(chosenSubjects, cleanLabel),
        ]);
        if (cancelled) return;
        setShareCode(code);
        setShareLink(link);

        try {
          const matrix = encodeQrMatrix(link);
          const svgUri = qrMatrixToSvgDataUri(matrix, 4);
          if (cancelled) return;
          setQrMatrix(matrix);
          setQrSvgUri(svgUri);
          setQrTooLargeError(null);
        } catch (qrErr: unknown) {
          if (cancelled) return;
          setQrMatrix(null);
          setQrSvgUri(null);
          const msg = qrErr instanceof Error ? qrErr.message : String(qrErr);
          setQrTooLargeError(
            msg.includes('too long')
              ? 'Timetable too large for a single QR code — share the link or .bunkcalc file below.'
              : 'Could not render QR preview — share the link or .bunkcalc file below.'
          );
        }
      } catch (err: unknown) {
        if (cancelled) return;
        setShareCode('');
        setShareLink('');
        setQrMatrix(null);
        setQrSvgUri(null);
        setQrTooLargeError(
          err instanceof Error ? err.message : 'Unable to encode section timetable.'
        );
      }
    };

    void buildShare();
    return () => {
      cancelled = true;
    };
  }, [isOpen, chosenSubjects, sectionName]);

  if (!isOpen) return null;

  const toggleSubject = (id: string) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const toggleAll = () => {
    if (chosenSubjects.length === subjects.length) {
      setExcludedIds(new Set(subjects.map((s) => s.id)));
    } else {
      setExcludedIds(new Set());
    }
  };

  const handleCopy = async (kind: 'link' | 'code') => {
    const value = kind === 'link' ? shareLink : shareCode;
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedMode(kind);
      window.setTimeout(() => setCopiedMode((c) => (c === kind ? null : c)), 2000);
    } catch {
      onShowNotice?.({
        title: 'Clipboard Unavailable',
        message: 'Could not copy to clipboard automatically. Please use Share .bunkcalc File instead.',
        type: 'alert',
      });
    }
  };

  const slugLabel =
    sectionName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'section';

  const handleShareFile = async () => {
    if (chosenSubjects.length === 0 || isExporting) return;
    setIsExporting('file');
    try {
      const jsonStr = buildSectionShareFileJson(
        chosenSubjects,
        sectionName.trim() || undefined
      );
      await shareOrDownloadFile({
        fileName: `bunkcalc_${slugLabel}_timetable.bunkcalc`,
        base64Data: toBase64(jsonStr),
        webBlobParts: [jsonStr],
        mimeType: 'application/json',
        title: sectionName.trim()
          ? `BunkCalc Timetable — ${sectionName.trim()}`
          : 'BunkCalc Section Timetable',
        text: 'Open this .bunkcalc file in BunkCalc to import our class timetable offline.',
        dialogTitle: 'Share Section Timetable File',
      });
    } catch (err: unknown) {
      onShowNotice?.({
        title: 'Share Failed',
        message: err instanceof Error ? err.message : 'Could not export .bunkcalc file.',
        type: 'error',
      });
    } finally {
      setIsExporting(null);
    }
  };

  const handleShareQrPng = async () => {
    if (!qrMatrix || isExporting) return;
    setIsExporting('qr');
    try {
      const pngBase64 = qrMatrixToPngBase64(qrMatrix, 10, 4);
      const bin = atob(pngBase64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) {
        bytes[i] = bin.charCodeAt(i);
      }
      await shareOrDownloadFile({
        fileName: `bunkcalc_${slugLabel}_qr.png`,
        base64Data: pngBase64,
        webBlobParts: [bytes.buffer],
        mimeType: 'image/png',
        title: sectionName.trim()
          ? `BunkCalc QR — ${sectionName.trim()}`
          : 'BunkCalc Section Timetable QR',
        text: 'Scan this QR code in BunkCalc to import our section timetable offline.',
        dialogTitle: 'Share Section QR Image',
      });
    } catch (err: unknown) {
      onShowNotice?.({
        title: 'QR Export Failed',
        message: err instanceof Error ? err.message : 'Could not export QR image.',
        type: 'error',
      });
    } finally {
      setIsExporting(null);
    }
  };

  const handleNativeShareLink = async () => {
    if (!shareLink) return;
    try {
      suppressAppLockTemporarily();
      if (navigator.share) {
        await navigator.share({
          title: sectionName.trim()
            ? `BunkCalc Timetable — ${sectionName.trim()}`
            : 'BunkCalc Section Timetable',
          text: `Tap this link to load ${chosenSubjects.length} subject(s) in BunkCalc:\n${shareLink}`,
        });
        return;
      }
      await handleCopy('link');
    } catch {
      // User dismissed share sheet or share unavailable; fallback silently
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="share-section-title"
      className="fixed inset-0 z-[70] bg-[var(--neu-bg)] text-slate-900 dark:text-white flex flex-col pt-safe pb-safe animate-in fade-in duration-150"
    >
      {/* Header */}
      <header className="px-5 py-4 border-b border-black/[0.08] dark:border-white/[0.08] bg-[var(--neu-surface)] flex items-center justify-between gap-3 shrink-0">
        <div className="min-w-0">
          <p className="text-[10px] font-black uppercase tracking-widest text-purple-500">
            Zero-AI Instant Transfer
          </p>
          <h2
            id="share-section-title"
            className="text-lg font-black tracking-tight truncate"
          >
            Share Section Timetable
          </h2>
        </div>

        <button
          type="button"
          onClick={handleClose}
          aria-label="Close share section"
          className="neu-btn w-10 h-10 rounded-2xl flex items-center justify-center text-slate-600 dark:text-slate-300 active:scale-[0.97] transition-transform cursor-pointer shrink-0"
        >
          <X size={20} weight="Outline" />
        </button>
      </header>

      {/* Main Content */}
      <div className="flex-1 overflow-y-auto p-5 space-y-5 max-w-2xl w-full mx-auto">
        {/* Privacy Guarantee */}
        <div className="neu-card rounded-3xl p-4 flex items-start gap-3 border border-emerald-500/20 bg-emerald-500/5">
          <Qr size={20} weight="Filled" className="text-emerald-500 shrink-0 mt-0.5" />
          <p className="text-xs text-slate-600 dark:text-slate-300 font-medium leading-relaxed">
            Shares only subject names, credits, rooms, faculty, and weekly slots. Your personal attended/missed counts are stripped automatically, and classmates import 100% offline.
          </p>
        </div>

        {/* Section Name Input */}
        <div className="neu-card rounded-3xl p-5 space-y-2.5">
          <label
            htmlFor="share-section-name"
            className="block text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400"
          >
            Section / Batch Name (Optional)
          </label>
          <input
            id="share-section-name"
            type="text"
            value={sectionName}
            onChange={(e) => setSectionName(e.target.value)}
            placeholder="e.g. CSE-2, Batch B1"
            maxLength={30}
            className="neu-input w-full rounded-2xl px-4 py-3 text-sm font-bold outline-none"
          />
        </div>

        {/* QR Code Card */}
        <div className="neu-card rounded-3xl p-5 flex flex-col items-center text-center gap-4">
          {qrSvgUri && qrMatrix ? (
            <>
              <div className="bg-white p-3.5 rounded-2xl shadow-sm border border-black/[0.08]">
                <img
                  src={qrSvgUri}
                  alt="Section timetable QR code"
                  className="w-56 h-56 sm:w-64 sm:h-64 block"
                  style={{ imageRendering: 'pixelated' }}
                />
              </div>
              <div className="space-y-1">
                <p className="text-xs font-black text-slate-800 dark:text-slate-100">
                  Classmate scans this in Import Timetable
                </p>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {chosenSubjects.length} subject(s) • QR v{qrMatrix.version} ({shareLink.length} chars)
                </p>
              </div>
            </>
          ) : (
            <div className="neu-inset rounded-2xl p-5 w-full flex items-start gap-3 text-left">
              <AlertTriangle size={20} weight="Filled" className="text-amber-500 shrink-0 mt-0.5" />
              <p className="text-xs font-semibold text-amber-600 dark:text-amber-400 leading-relaxed">
                {qrTooLargeError || 'Generating QR code...'}
              </p>
            </div>
          )}

          {/* Share Action Buttons */}
          <div className="grid grid-cols-2 gap-2.5 w-full pt-1">
            <button
              type="button"
              disabled={!shareLink}
              onClick={() => handleCopy('link')}
              className="neu-btn py-3 px-3 rounded-2xl text-xs font-black flex items-center justify-center gap-2 text-blue-600 dark:text-blue-400 active:scale-[0.98] disabled:opacity-50 cursor-pointer"
            >
              {copiedMode === 'link' ? (
                <>
                  <Check size={16} weight="Outline" className="text-emerald-500" />
                  <span className="text-emerald-600 dark:text-emerald-400">Link Copied</span>
                </>
              ) : (
                <>
                  <DocumentCopy size={16} weight="Outline" />
                  <span>Copy Share Link</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={!shareCode}
              onClick={() => handleCopy('code')}
              className="neu-btn py-3 px-3 rounded-2xl text-xs font-black flex items-center justify-center gap-2 text-slate-700 dark:text-slate-200 active:scale-[0.98] disabled:opacity-50 cursor-pointer"
            >
              {copiedMode === 'code' ? (
                <>
                  <Check size={16} weight="Outline" className="text-emerald-500" />
                  <span className="text-emerald-600 dark:text-emerald-400">Code Copied</span>
                </>
              ) : (
                <>
                  <DocumentCopy size={16} weight="Outline" />
                  <span>Copy Share Code</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={chosenSubjects.length === 0 || isExporting !== null}
              onClick={handleShareFile}
              className="neu-btn py-3 px-3 rounded-2xl text-xs font-black flex items-center justify-center gap-2 text-purple-600 dark:text-purple-400 active:scale-[0.98] disabled:opacity-50 cursor-pointer"
            >
              <Share size={16} weight="Outline" />
              <span>
                {isExporting === 'file' ? 'Preparing...' : 'Share .bunkcalc File'}
              </span>
            </button>

            <button
              type="button"
              disabled={!qrMatrix || isExporting !== null}
              onClick={handleShareQrPng}
              className="neu-btn py-3 px-3 rounded-2xl text-xs font-black flex items-center justify-center gap-2 text-emerald-600 dark:text-emerald-400 active:scale-[0.98] disabled:opacity-50 cursor-pointer"
            >
              <Download size={16} weight="Outline" />
              <span>
                {isExporting === 'qr' ? 'Exporting...' : 'Share QR Image'}
              </span>
            </button>
          </div>

          {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
            <button
              type="button"
              disabled={!shareLink}
              onClick={handleNativeShareLink}
              className="w-full neu-btn-primary py-3 rounded-2xl text-xs font-black uppercase tracking-wider text-white flex items-center justify-center gap-2 active:scale-[0.98] disabled:opacity-50 cursor-pointer"
            >
              <Share size={16} weight="Outline" />
              <span>Send Link via WhatsApp / Chat</span>
            </button>
          )}
        </div>

        {/* Selectable Subject Checklist */}
        <div className="neu-card rounded-3xl p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400">
              Subjects to Include ({chosenSubjects.length}/{subjects.length})
            </span>
            <button
              type="button"
              onClick={toggleAll}
              className="text-xs font-black text-blue-500 active:scale-[0.98] cursor-pointer"
            >
              {chosenSubjects.length === subjects.length ? 'Deselect All' : 'Select All'}
            </button>
          </div>

          <div className="space-y-2">
            {subjects.map((subj) => {
              const checked = !excludedIds.has(subj.id);
              return (
                <button
                  key={subj.id}
                  type="button"
                  onClick={() => toggleSubject(subj.id)}
                  className={`w-full rounded-2xl p-3.5 flex items-center gap-3 text-left transition-all active:scale-[0.99] cursor-pointer ${
                    checked
                      ? 'neu-inset border border-blue-500/20'
                      : 'neu-flat-sm opacity-60'
                  }`}
                >
                  <div
                    className={`w-5 h-5 rounded-md flex items-center justify-center shrink-0 ${
                      checked
                        ? 'bg-blue-500 text-white'
                        : 'neu-inset text-transparent'
                    }`}
                  >
                    <Check size={14} weight="Outline" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-black truncate">{subj.name}</p>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                      {subj.credits} cr • {subj.schedule.length} slot(s)/week
                      {subj.isLab ? ' • Lab' : ''}
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};

export default ShareSectionModal;
