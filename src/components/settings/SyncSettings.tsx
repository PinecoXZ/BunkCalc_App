import React, { useEffect, useState } from 'react';
import { Calendar, Flash, Plus, Qr } from 'reicon-react';
import {
  getNativeWidgetSupport,
  requestPinNativeWidget,
  type NativeWidgetSupport,
  type NativeWidgetType,
} from '../../lib/nativeWidgetBridge';
import type { Subject, AppSettings, AttendanceRecord } from '../../lib/types';
import SubHeader from './SubHeader';

interface SyncSettingsProps {
  subjects: Subject[];
  settings: AppSettings;
  records: AttendanceRecord[];
  onBack: () => void;
  onOpenShareSection?: () => void;
  onShowModal: (modal: {
    isOpen: boolean;
    title: string;
    message: string;
    type?: 'error' | 'alert' | 'success' | 'confirm';
    confirmText?: string;
    onConfirm: () => void;
  }) => void;
}

export const SyncSettings: React.FC<SyncSettingsProps> = ({
  subjects,
  settings,
  records,
  onBack,
  onOpenShareSection,
  onShowModal,
}) => {
  const [isExportingIcs, setIsExportingIcs] = useState(false);
  const [isSyncingWidgets, setIsSyncingWidgets] = useState(false);
  const [widgetSupport, setWidgetSupport] = useState<NativeWidgetSupport>({
    canPin: false,
    compactCount: 0,
    scheduleCount: 0,
  });

  useEffect(() => {
    let cancelled = false;
    void getNativeWidgetSupport().then((info) => {
      if (!cancelled) setWidgetSupport(info);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handlePinWidget = async (type: NativeWidgetType, label: string) => {
    try {
      const { syncWidgetData } = await import('../../lib/widgetData');
      await syncWidgetData(subjects, records, settings);
      await requestPinNativeWidget(type);
      const updated = await getNativeWidgetSupport();
      setWidgetSupport(updated);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      onShowModal({
        isOpen: true,
        title: `Could Not Pin ${label}`,
        message:
          msg ||
          'Long-press an empty space on your home screen, open Widgets, and drag BunkCalc to your home screen.',
        type: 'alert',
        confirmText: 'OK',
        onConfirm: () => {},
      });
    }
  };

  const totalInstalledWidgets =
    widgetSupport.compactCount + widgetSupport.scheduleCount;

  return (
    <div className="animate-in fade-in duration-150 space-y-6">
      <SubHeader
        title="Calendar Sync & Widgets"
        subtitle="Export schedule to external calendars & Android widgets"
        onBack={onBack}
      />

      {onOpenShareSection && subjects.length > 0 && (
        <div className="neu-card rounded-3xl p-5 space-y-4 border border-purple-500/20">
          <div className="flex items-start gap-3.5">
            <div className="w-11 h-11 rounded-2xl neu-inset flex items-center justify-center text-purple-500 shrink-0">
              <Qr size={20} weight="Outline" />
            </div>
            <div>
              <p className="text-sm font-bold text-slate-900 dark:text-white">
                Share Section Timetable
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed font-medium">
                Generate an offline QR code, deep link, or .bunkcalc file so classmates can import your entire class schedule in one tap without AI.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenShareSection}
            className="w-full neu-btn py-3 rounded-2xl text-xs font-black uppercase tracking-wider text-purple-600 dark:text-purple-400 flex items-center justify-center gap-2 active:scale-[0.98] cursor-pointer"
          >
            <Qr size={16} weight="Outline" />
            <span>Open Section Share QR</span>
          </button>
        </div>
      )}

      <div className="neu-card rounded-3xl p-5 space-y-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-2xl neu-inset flex items-center justify-center text-purple-500 shrink-0">
            <Calendar size={20} weight="Outline" />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-900 dark:text-white">External Calendar Exporter</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed font-medium">
              Export your full recurring timetable into Google Calendar, Apple Calendar, or Outlook with classroom locations and holiday break exclusions.
            </p>
          </div>
        </div>

        <div className="neu-inset p-4.5 rounded-2xl flex justify-between items-center">
          <div>
            <p className="text-xs font-bold text-slate-900 dark:text-white">Export to Calendar (.ics)</p>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">
              RFC 5545 iCalendar standard format
            </p>
          </div>
          <button 
            disabled={isExportingIcs}
            onClick={async () => {
              if (isExportingIcs) return;
              setIsExportingIcs(true);
              try {
                const { exportTimetableToICS } = await import('../../lib/icsExporter');
                const res = await exportTimetableToICS(subjects, settings);
                if (res.success) {
                  onShowModal({
                    isOpen: true,
                    title: "Calendar Exported",
                    message: "Your semester class timetable and break schedule were exported as an .ics file.",
                    type: "success",
                    confirmText: "Done",
                    onConfirm: () => {},
                  });
                } else {
                  onShowModal({
                    isOpen: true,
                    title: "Export Failed",
                    message: res.error || "Could not generate your .ics calendar file.",
                    type: "error",
                    confirmText: "OK",
                    onConfirm: () => {},
                  });
                }
              } catch (err: unknown) {
                const errorMsg = err instanceof Error ? err.message : String(err);
                onShowModal({
                  isOpen: true,
                  title: "Export Failed",
                  message: errorMsg || "Could not generate your .ics calendar file.",
                  type: "error",
                  confirmText: "OK",
                  onConfirm: () => {},
                });
              } finally {
                setIsExportingIcs(false);
              }
            }}
            className="neu-btn px-4 py-2.5 rounded-xl text-purple-600 dark:text-purple-400 text-xs font-black uppercase tracking-wider flex items-center gap-1.5 disabled:opacity-60"
          >
            <Calendar size={14} weight="Outline" />
            <span>{isExportingIcs ? 'Exporting...' : 'Export .ics'}</span>
          </button>
        </div>
      </div>

      {/* Android Home Screen Widgets */}
      <div className="neu-card rounded-3xl p-5 space-y-4">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-2xl neu-inset flex items-center justify-center text-blue-500 shrink-0">
            <Flash size={20} weight="Filled" />
          </div>
          <div>
            <p className="text-sm font-bold text-slate-900 dark:text-white">Android Home Screen Widgets</p>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 leading-relaxed font-medium">
              Add live auto-themed Attendance Summary (2×2) or Today&apos;s Class Schedule (4×2) widgets directly to your home screen. Updates automatically whenever you log attendance.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => void handlePinWidget('compact', '2×2 Summary Widget')}
            className="neu-btn p-3.5 rounded-2xl text-left space-y-1 active:scale-[0.98] cursor-pointer"
          >
            <div className="flex items-center justify-between gap-2 text-blue-600 dark:text-blue-400">
              <span className="text-xs font-black">2×2 Summary</span>
              <Plus size={14} weight="Outline" />
            </div>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-snug tabular-nums">
              Ring %, safe bunks &amp; next class
            </p>
          </button>

          <button
            type="button"
            onClick={() => void handlePinWidget('schedule', "4×2 Today Schedule")}
            className="neu-btn p-3.5 rounded-2xl text-left space-y-1 active:scale-[0.98] cursor-pointer"
          >
            <div className="flex items-center justify-between gap-2 text-emerald-600 dark:text-emerald-400">
              <span className="text-xs font-black">4×2 Today</span>
              <Plus size={14} weight="Outline" />
            </div>
            <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-snug">
              Today&apos;s slots, rooms &amp; live badge
            </p>
          </button>
        </div>

        <div className="neu-inset p-4.5 rounded-2xl flex justify-between items-center gap-3">
          <div className="min-w-0">
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block mb-1">Live Widget Status</span>
            <div className="flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0"></span>
              <span className="text-xs font-bold text-slate-700 dark:text-slate-200 tabular-nums truncate">
                {subjects.length} courses •{' '}
                {totalInstalledWidgets > 0
                  ? `${totalInstalledWidgets} widget(s) pinned`
                  : 'Cache synced'}
              </span>
            </div>
          </div>
          <button
            type="button"
            disabled={isSyncingWidgets}
            onClick={async () => {
              setIsSyncingWidgets(true);
              try {
                const { syncWidgetData } = await import('../../lib/widgetData');
                await syncWidgetData(subjects, records, settings);
                const updated = await getNativeWidgetSupport();
                setWidgetSupport(updated);
                onShowModal({
                  isOpen: true,
                  title: "Widgets Refreshed",
                  message: "Latest attendance percentages, safe bunk buffers, and today's class timings were pushed to your widgets.",
                  type: "success",
                  confirmText: "OK",
                  onConfirm: () => {},
                });
              } finally {
                setIsSyncingWidgets(false);
              }
            }}
            className="neu-btn px-3.5 py-2 rounded-xl text-blue-600 dark:text-blue-400 text-xs font-black uppercase tracking-wider shrink-0 active:scale-[0.98] cursor-pointer disabled:opacity-50"
          >
            {isSyncingWidgets ? 'Syncing...' : 'Refresh'}
          </button>
        </div>
      </div>
    </div>
  );
};

export default SyncSettings;

