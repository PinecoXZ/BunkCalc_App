import React, { useEffect, useRef } from 'react';

interface Props {
  subjectName: string;
  status: 'present' | 'absent' | 'cancelled';
  onUndo: () => void;
  onDismiss: () => void;
}

const statusConfig: Record<Props['status'], { label: string; color: string; progressColor: string }> = {
  present: { label: 'Present', color: 'text-green-500', progressColor: 'bg-green-500' },
  absent: { label: 'Absent', color: 'text-red-500', progressColor: 'bg-red-500' },
  cancelled: { label: 'Cancelled', color: 'text-slate-400', progressColor: 'bg-slate-400' },
};

const UndoToast: React.FC<Props> = ({ subjectName, status, onUndo, onDismiss }) => {
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { label, color, progressColor } = statusConfig[status];

  useEffect(() => {
    timerRef.current = setTimeout(() => {
      onDismiss();
    }, 8000);

    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, [onDismiss]);

  const handleUndo = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
    }
    onUndo();
    onDismiss();
  };

  return (
    <>
      <style>{`
        @keyframes undoToastSlideUp {
          from {
            transform: translateY(100%);
            opacity: 0;
          }
          to {
            transform: translateY(0);
            opacity: 1;
          }
        }

        @keyframes undoToastProgressShrink {
          from {
            transform: scaleX(1);
          }
          to {
            transform: scaleX(0);
          }
        }
      `}</style>

      <div
        className="fixed bottom-24 left-4 right-4 z-50 max-w-md mx-auto"
        style={{
          animation: 'undoToastSlideUp 0.25s cubic-bezier(0.22, 1, 0.36, 1) forwards',
        }}
        role="alert"
        aria-live="assertive"
      >
        <div
          className="relative bg-white dark:bg-[#1a202c] border border-black/[0.08] dark:border-white/[0.12] rounded-2xl p-4 overflow-hidden"
          style={{ boxShadow: '0 12px 32px rgba(0, 0, 0, 0.28)' }}
        >
          {/* Content row */}
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-slate-800 dark:text-slate-100 flex-1 min-w-0">
              Marked{' '}
              <span className="font-bold text-slate-900 dark:text-white truncate">{subjectName}</span>
              {' '}as{' '}
              <span className={`font-black ${color}`}>{label}</span>
            </p>

            <button
              type="button"
              onClick={handleUndo}
              className="neu-btn text-blue-600 dark:text-blue-400 font-black uppercase text-xs shrink-0 px-3.5 py-2 rounded-xl transition-all cursor-pointer"
              aria-label="Undo action"
            >
              Undo
            </button>
          </div>

          {/* Progress bar (GPU scaleX, zero layout reflow) */}
          <div className="absolute bottom-0 left-0 right-0 h-1 bg-[var(--neu-inset-dark)]/20">
            <div
              className={`h-full w-full origin-left rounded-b-2xl will-change-transform ${progressColor}`}
              style={{
                animation: 'undoToastProgressShrink 8s linear forwards',
              }}
            />
          </div>
        </div>
      </div>
    </>
  );
};

export default UndoToast;
