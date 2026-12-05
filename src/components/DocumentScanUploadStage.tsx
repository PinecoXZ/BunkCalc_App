import React from 'react';
import { DocumentUpload, Flash, Upload } from 'reicon-react';

export interface DocumentScanHintConfig {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  helpText: string;
  maxLength?: number;
  inputMode?: React.HTMLAttributes<HTMLInputElement>['inputMode'];
  inputClassName?: string;
}

export interface DocumentScanUploadStageProps {
  hint?: DocumentScanHintConfig;
  isProcessing: boolean;
  progressText: string;
  processingSubtitle: string;
  uploadTitle: string;
  uploadSubtitle: string;
  accept: string;
  fileInputRef?: React.RefObject<HTMLInputElement | null>;
  onBeforePickFile?: () => void;
  onFileChange: (e: React.ChangeEvent<HTMLInputElement>) => void;
  extraAction?: React.ReactNode;
  offlineBadgeTitle: string;
  offlineBadgeSubtitle?: string;
  aiReady: boolean;
  aiBadgeReadyText: string;
  pasteToggleLabel: string;
  showPasteBox: boolean;
  onTogglePasteBox: () => void;
  pastedText: string;
  onPastedTextChange: (value: string) => void;
  pastePlaceholder: string;
  pasteButtonLabel: string;
  onParsePasted: () => void;
}

export const DocumentScanUploadStage: React.FC<DocumentScanUploadStageProps> = ({
  hint,
  isProcessing,
  progressText,
  processingSubtitle,
  uploadTitle,
  uploadSubtitle,
  accept,
  fileInputRef,
  onBeforePickFile,
  onFileChange,
  extraAction,
  offlineBadgeTitle,
  offlineBadgeSubtitle = 'Offline on device',
  aiReady,
  aiBadgeReadyText,
  pasteToggleLabel,
  showPasteBox,
  onTogglePasteBox,
  pastedText,
  onPastedTextChange,
  pastePlaceholder,
  pasteButtonLabel,
  onParsePasted,
}) => {
  return (
    <>
      {hint && (
        <div className="neu-card rounded-3xl p-5 space-y-2.5">
          <label
            htmlFor={hint.id}
            className="block text-[10px] font-black uppercase tracking-widest text-slate-500 dark:text-slate-400"
          >
            {hint.label}
          </label>
          <input
            id={hint.id}
            type="text"
            inputMode={hint.inputMode}
            value={hint.value}
            onChange={(e) => hint.onChange(e.target.value)}
            placeholder={hint.placeholder}
            maxLength={hint.maxLength}
            className={`neu-input w-full rounded-2xl px-4 py-3 text-sm font-bold outline-none ${hint.inputClassName ?? ''}`}
          />
          <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium leading-relaxed">
            {hint.helpText}
          </p>
        </div>
      )}

      <div className="neu-card rounded-3xl p-5 space-y-4">
        {isProcessing ? (
          <div className="py-10 flex flex-col items-center justify-center text-center gap-3">
            <div className="w-12 h-12 rounded-2xl neu-inset flex items-center justify-center text-blue-500">
              <div className="w-6 h-6 border-2 border-blue-500 border-t-transparent rounded-full animate-spin" />
            </div>
            <p className="text-sm font-black">{progressText}</p>
            <p className="text-xs text-slate-500 dark:text-slate-400">{processingSubtitle}</p>
          </div>
        ) : (
          <>
            <label
              onClick={onBeforePickFile}
              className="neu-inset rounded-2xl p-6 flex flex-col items-center justify-center text-center gap-3 cursor-pointer hover:opacity-95 active:scale-[0.99] transition-all border border-dashed border-blue-500/30"
            >
              <div className="w-12 h-12 rounded-2xl neu-btn flex items-center justify-center text-blue-500">
                <Upload size={24} weight="Outline" />
              </div>
              <div>
                <p className="text-sm font-black">{uploadTitle}</p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">{uploadSubtitle}</p>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept={accept}
                onChange={onFileChange}
                className="hidden"
              />
            </label>

            {extraAction}

            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <div className="neu-inset rounded-2xl p-3 flex items-center gap-2.5">
                <DocumentUpload size={18} weight="Filled" className="text-blue-500 shrink-0" />
                <div className="min-w-0">
                  <p className="text-[11px] font-black leading-tight">{offlineBadgeTitle}</p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">{offlineBadgeSubtitle}</p>
                </div>
              </div>
              <div className="neu-inset rounded-2xl p-3 flex items-center gap-2.5">
                <Flash size={18} weight="Filled" className="text-purple-500 shrink-0" />
                <div className="min-w-0">
                  <p className="text-[11px] font-black leading-tight">AI Image Scan</p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400">
                    {aiReady ? aiBadgeReadyText : 'Key not set in build'}
                  </p>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      <div className="neu-card rounded-3xl p-5 space-y-3">
        <button
          type="button"
          onClick={onTogglePasteBox}
          className="w-full flex items-center justify-between text-xs font-black uppercase tracking-wider text-slate-600 dark:text-slate-300 cursor-pointer"
        >
          <span>{pasteToggleLabel}</span>
          <span>{showPasteBox ? 'Hide' : 'Expand'}</span>
        </button>

        {showPasteBox && (
          <div className="space-y-3 pt-1">
            <textarea
              rows={4}
              value={pastedText}
              onChange={(e) => onPastedTextChange(e.target.value)}
              placeholder={pastePlaceholder}
              className="neu-input w-full rounded-2xl p-3.5 text-xs font-mono outline-none"
            />
            <button
              type="button"
              onClick={onParsePasted}
              className="neu-btn px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-wider text-blue-600 dark:text-blue-400 active:scale-[0.98] cursor-pointer"
            >
              {pasteButtonLabel}
            </button>
          </div>
        )}
      </div>
    </>
  );
};
