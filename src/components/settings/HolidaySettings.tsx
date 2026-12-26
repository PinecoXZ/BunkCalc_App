import React, { useState } from 'react';
import { DocumentUpload, Pen, Trash } from 'reicon-react';
import { v4 as uuidv4 } from 'uuid';
import type { AppSettings, Holiday } from '../../lib/types';
import SubHeader from './SubHeader';
import { sanitizeName } from '../../lib/validation';
import { deduplicateHolidays } from '../../lib/importActions';
import { parseICSFile, HOLIDAY_PRESETS } from '../../lib/icsParser';
import { suppressAppLockTemporarily } from '../../lib/appLockBridge';

interface HolidaySettingsProps {
  settings: AppSettings;
  addHoliday: (holiday: Holiday) => void;
  addMultipleHolidays: (holidays: Holiday[]) => void;
  updateHoliday: (holiday: Holiday) => void;
  deleteHoliday: (id: string) => void;
  onOpenCalendarScan?: () => void;
  onBack: () => void;
  onShowModal: (modal: {
    isOpen: boolean;
    title: string;
    message: string;
    type?: 'error' | 'alert' | 'success' | 'confirm';
    confirmText?: string;
    onConfirm: () => void;
  }) => void;
}

export const HolidaySettings: React.FC<HolidaySettingsProps> = ({
  settings,
  addHoliday,
  addMultipleHolidays,
  updateHoliday,
  deleteHoliday,
  onOpenCalendarScan,
  onBack,
  onShowModal,
}) => {
  const [editingHoliday, setEditingHoliday] = useState<Holiday | null>(null);
  const [holidayName, setHolidayName] = useState('');
  const [holidayStart, setHolidayStart] = useState('');
  const [holidayEnd, setHolidayEnd] = useState('');

  const deduplicateNewHolidays = (incoming: Holiday[]): Holiday[] =>
    deduplicateHolidays(incoming, settings.holidays || []);

  const resetForm = () => {
    setEditingHoliday(null);
    setHolidayName('');
    setHolidayStart('');
    setHolidayEnd('');
  };

  return (
    <div className="animate-in fade-in duration-150 space-y-6">
      <SubHeader
        title="College Holidays & Exam Breaks"
        subtitle="Manage official breaks & semester exclusions"
        onBack={onBack}
      />

      {onOpenCalendarScan && (
        <button
          type="button"
          onClick={onOpenCalendarScan}
          className="w-full neu-card rounded-3xl p-4.5 flex items-center justify-between gap-3 text-left border border-blue-500/20 active:scale-[0.98] transition-transform cursor-pointer"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl neu-inset flex items-center justify-center text-blue-500 shrink-0">
              <DocumentUpload size={20} weight="Outline" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-black text-slate-900 dark:text-white truncate">
                Scan Semester Calendar
              </p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 font-medium">
                Photo or PDF • Extract holidays &amp; exam breaks
              </p>
            </div>
          </div>
          <span className="neu-btn px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-wider text-blue-600 dark:text-blue-400 shrink-0">
            Scan
          </span>
        </button>
      )}

      <div className="neu-card rounded-3xl p-5 space-y-5">
        <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed font-medium">
          Add official college holidays or exam breaks. Dates inside these ranges are automatically excluded from your remaining class budget.
        </p>

        <div className="neu-inset p-4.5 rounded-2xl space-y-3.5">
          {editingHoliday && (
            <div className="flex justify-between items-center bg-blue-500/15 border border-blue-500/30 px-3 py-1.5 rounded-xl text-xs text-blue-600 dark:text-blue-400 font-bold">
              <span className="flex items-center gap-1.5">
                <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                </svg>
                <span>Editing "{editingHoliday.name}"</span>
              </span>
              <button 
                onClick={resetForm}
                className="text-[10px] underline hover:text-blue-700 dark:hover:text-blue-300 font-semibold"
              >
                Cancel
              </button>
            </div>
          )}
          <div>
            <label htmlFor="holiday-name-input" className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
              {editingHoliday ? 'Edit Break Name' : 'Break Name'}
            </label>
            <input 
              id="holiday-name-input"
              placeholder="e.g. Puja / Diwali Vacation" 
              value={holidayName}
              onChange={(e) => setHolidayName(e.target.value)}
              className="w-full neu-input rounded-xl p-2.5 text-xs font-bold outline-none text-slate-900 dark:text-white"
            />
          </div>
          <div className="flex gap-3">
            <div className="flex-1">
              <label htmlFor="holiday-start-input" className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">Start Date</label>
              <input 
                id="holiday-start-input"
                type="date" 
                value={holidayStart}
                onChange={(e) => {
                  setHolidayStart(e.target.value);
                  if (!holidayEnd) setHolidayEnd(e.target.value);
                }}
                className="w-full neu-input rounded-xl p-2.5 text-xs font-bold outline-none text-slate-900 dark:text-white"
              />
            </div>
            <div className="flex-1">
              <label htmlFor="holiday-end-input" className="block text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">End Date</label>
              <input 
                id="holiday-end-input"
                type="date" 
                value={holidayEnd}
                onChange={(e) => setHolidayEnd(e.target.value)}
                className="w-full neu-input rounded-xl p-2.5 text-xs font-bold outline-none text-slate-900 dark:text-white"
              />
            </div>
          </div>
          
          {editingHoliday ? (
            <div className="flex gap-2.5 pt-1">
              <button 
                disabled={!holidayName.trim() || !holidayStart || !holidayEnd}
                onClick={() => {
                  const sanitized = sanitizeName(holidayName);
                  if (!sanitized) return;
                  updateHoliday({
                    id: editingHoliday.id,
                    name: sanitized,
                    startDate: holidayStart,
                    endDate: holidayEnd >= holidayStart ? holidayEnd : holidayStart,
                  });
                  resetForm();
                }}
                className="flex-1 bg-emerald-600 hover:bg-emerald-500 active:scale-95 text-white py-2.5 rounded-xl text-xs font-black uppercase tracking-wider disabled:opacity-50 transition-all shadow-md shadow-emerald-500/20"
              >
                Save Changes
              </button>
              <button 
                onClick={resetForm}
                className="px-4 neu-btn text-slate-700 dark:text-slate-200 rounded-xl text-xs font-bold"
              >
                Cancel
              </button>
            </div>
          ) : (
            <button 
              disabled={!holidayName.trim() || !holidayStart || !holidayEnd}
              onClick={() => {
                const sanitized = sanitizeName(holidayName);
                if (!sanitized) return;
                addHoliday({
                  id: uuidv4(),
                  name: sanitized,
                  startDate: holidayStart,
                  endDate: holidayEnd >= holidayStart ? holidayEnd : holidayStart,
                });
                resetForm();
              }}
              className="w-full neu-btn-primary py-2.5 rounded-xl text-xs font-black uppercase tracking-wider disabled:opacity-50"
            >
              + Add Holiday Break
            </button>
          )}

          {/* Academic Calendar Presets & ICS Import */}
          <div className="pt-3.5 border-t border-slate-200/60 dark:border-slate-800/80 flex flex-col gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Quick Calendar Presets & Import
            </span>
            <div className="flex gap-2">
              <select 
                aria-label="Load Indian College Holiday Preset"
                onChange={(e) => {
                  const presetIndex = Number(e.target.value);
                  if (isNaN(presetIndex) || presetIndex < 0) return;
                  const preset = HOLIDAY_PRESETS[presetIndex];
                  if (!preset) return;
                  const holidaysToAdd = deduplicateNewHolidays(
                    preset.holidays.map(h => ({
                      id: uuidv4(),
                      name: h.name,
                      startDate: h.startDate,
                      endDate: h.endDate,
                    }))
                  );
                  if (holidaysToAdd.length > 0) {
                    addMultipleHolidays(holidaysToAdd);
                  }
                  onShowModal({
                    isOpen: true,
                    title: holidaysToAdd.length > 0 ? "Preset Applied" : "Already Added",
                    message: holidaysToAdd.length > 0
                      ? `Added ${holidaysToAdd.length} holiday breaks from "${preset.name}".`
                      : `All holidays from "${preset.name}" are already in your schedule.`,
                    type: holidaysToAdd.length > 0 ? "success" : "alert",
                    confirmText: holidaysToAdd.length > 0 ? "Great!" : "OK",
                    onConfirm: () => {},
                  });
                  e.target.value = "";
                }}
                defaultValue=""
                className="flex-1 neu-input rounded-xl px-3 py-2 text-xs font-bold outline-none text-slate-900 dark:text-white cursor-pointer"
              >
                <option value="" disabled className="bg-slate-50 dark:bg-slate-900">Load Indian College Presets</option>
                {HOLIDAY_PRESETS.map((p, idx) => (
                  <option key={idx} value={idx} className="bg-slate-50 dark:bg-slate-900">{p.name}</option>
                ))}
              </select>

              <label
                onClick={() => suppressAppLockTemporarily()}
                className="neu-btn px-3 py-2 rounded-xl text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer flex items-center gap-1.5"
              >
                <svg xmlns="http://www.w3.org/2000/svg" className="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" />
                </svg>
                <span>.ics</span>
                <input 
                  type="file" 
                  accept=".ics,text/calendar"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    try {
                      const text = await file.text();
                      const parsed = parseICSFile(text);
                      if (parsed.length === 0) {
                        onShowModal({
                          isOpen: true,
                          title: "No Events Found",
                          message: "Could not find valid calendar events in this .ics file.",
                          type: "error",
                          confirmText: "OK",
                          onConfirm: () => {},
                        });
                        return;
                      }
                      const uniqueParsed = deduplicateNewHolidays(parsed);
                      if (uniqueParsed.length > 0) {
                        addMultipleHolidays(uniqueParsed);
                      }
                      onShowModal({
                        isOpen: true,
                        title: uniqueParsed.length > 0 ? "Calendar Imported" : "Already Imported",
                        message: uniqueParsed.length > 0
                          ? `Successfully imported ${uniqueParsed.length} academic holidays from your .ics file!`
                          : "All events in this .ics file are already in your holiday list.",
                        type: uniqueParsed.length > 0 ? "success" : "alert",
                        confirmText: uniqueParsed.length > 0 ? "Done" : "OK",
                        onConfirm: () => {},
                      });
                    } catch {
                      onShowModal({
                        isOpen: true,
                        title: "Import Error",
                        message: "Failed to parse the calendar file.",
                        type: "error",
                        confirmText: "OK",
                        onConfirm: () => {},
                      });
                    } finally {
                      e.target.value = '';
                    }
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
          </div>
        </div>

        {/* List of Configured Holidays */}
        <div className="space-y-2.5">
          {(!settings.holidays || settings.holidays.length === 0) ? (
            <div className="text-center py-4 px-3 space-y-1">
              <p className="text-xs font-bold text-slate-600 dark:text-slate-300">No holidays configured yet</p>
              <p className="text-[11px] text-slate-400 dark:text-slate-500 max-w-[44ch] mx-auto leading-relaxed">
                Add breaks above, pick a preset, or import your academic calendar so BunkCalc excludes non-teaching days from your attendance target.
              </p>
            </div>
          ) : (
            settings.holidays.map((h) => (
              <div 
                key={h.id} 
                className={`flex justify-between items-center neu-flat-sm p-3.5 rounded-2xl text-xs transition-all ${
                  editingHoliday?.id === h.id 
                    ? 'ring-2 ring-blue-500/50 neu-inset' 
                    : ''
                }`}
              >
                <div>
                  <p className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    {h.name}
                    {editingHoliday?.id === h.id && (
                      <span className="text-[9px] bg-blue-500 text-white px-2 py-0.5 rounded-full font-bold">Editing</span>
                    )}
                  </p>
                  <p className="text-[10px] text-slate-500 dark:text-slate-400 mt-0.5">{h.startDate} to {h.endDate}</p>
                </div>
                <div className="flex items-center gap-1.5">
                  <button 
                    onClick={() => {
                      setEditingHoliday(h);
                      setHolidayName(h.name);
                      setHolidayStart(h.startDate);
                      setHolidayEnd(h.endDate);
                    }}
                    title="Edit Holiday"
                    className="neu-btn text-blue-500 p-2 rounded-xl"
                  >
                    <Pen size={16} weight="Outline" />
                  </button>
                  <button 
                    onClick={() => {
                      if (editingHoliday?.id === h.id) {
                        resetForm();
                      }
                      deleteHoliday(h.id);
                    }}
                    title="Delete Holiday"
                    className="neu-btn text-rose-500 p-2 rounded-xl"
                  >
                    <Trash size={16} weight="Outline" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

export default HolidaySettings;

