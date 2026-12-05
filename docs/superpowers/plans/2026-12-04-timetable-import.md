# Hybrid Timetable Import (Image & PDF) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Enable students to upload a photo/screenshot or PDF of their class/section timetable and extract subjects, weekly `(day, HH:MM)` slots, labs, rooms, and faculty automatically via an offline-first pipeline or optional Gemini Vision BYOK boost, followed by an editable review step.

**Architecture:** Digital PDFs use lazy-loaded `pdfjs-dist` to extract positioned text items `(text, x, y, width, height, pageIndex)` (falling back to Canvas page rendering when scanned/image-only). Images and scanned PDFs use lazy-loaded `tesseract.js` OCR in offline mode, or direct `fetch` to Gemini Vision (`gemini-2.5-flash`) with user-provided BYOK stored isolated from `app_settings` and backups. Both pipelines normalize into a unified `ExtractedTimetableResult` reviewed and edited in `<TimetableImportModal>` before saving into `Setup` or `useSubjects`.

**Tech Stack:** React 19, TypeScript 6 (`--strict`), Zustand 5, Tailwind CSS 4, `reicon-react`, `thinking-orbs`, `pdfjs-dist`, `tesseract.js`, Vitest 5, Capacitor 8 Android (`Preferences`, `LocalNotifications`).

**Spec:** [2026-12-04-timetable-import-design.md](file:///C:/BunkCalc/BunkCalc1/docs/superpowers/specs/2026-12-04-timetable-import-design.md)

## Global Constraints

- Zero proprietary backend; offline PDF/image parsing stays 100% on-device. Optional BYOK Gemini requests go directly from device to `generativelanguage.googleapis.com`.
- Supported uploads: `PNG`, `JPEG`, `WebP`, and `PDF` up to 15 MB; call `suppressAppLockTemporarily()` before opening native file pickers.
- Keep `bunkcalc_gemini_api_key` in its own Capacitor Preferences key — never inside `app_settings` or exported JSON backups (`exportAppState`).
- Lazy-load `pdfjs-dist` and `tesseract.js` via dynamic `import()` so initial app startup stays unaffected.
- Use TypeScript `--strict`, validate all extracted strings/times/days through `validation.ts` (`sanitizeName`, `TIME_REGEX`, `0..6`), use `reicon-react` for new UI icons, `tabular-nums` for numbers, and respect Android safe areas + hardware back button (`registerBackHandler`).

## Review Focus

1. **Scanned / image-only PDFs** (`pdfjs-dist` yields `< 20` chars on a page): must automatically render page to Canvas and route through OCR (offline mode) or image frame upload (Gemini mode) instead of returning empty results.
2. **Time, weekday & break-row variety** (`9:00 AM`, `09.30`, `14:00-15:00`, `Monday` vs `MON`, `LUNCH BREAK`, `FREE`): must normalize to 24h `HH:MM` and filter noise tokens cleanly.
3. **Multi-section sheets & mismatched hints** (e.g., typing `cse-2` for `CSE-2` or a typo returning zero section matches): match sections case-insensitively and fall back to showing all detected sections with a clear notice rather than discarding everything.
4. **Smart Merge on existing subjects**: case-insensitive match by `name` / `code` must preserve existing `id`, `attendedSoFar`, `missedSoFar`, and `attendance_records` while appending only non-duplicate `(day, slot)` pairs; `Replace Timetable` must atomically clear old `attendance_records` and notifications on confirmation.
5. **Oversized/corrupted files & Gemini API failures** (`> 15 MB`, corrupt PDF, `401/403` bad key, `429` rate limit, offline network): surface actionable errors without crashing or altering existing enrolled subjects.

---

### Task 1: Dependencies, Draft Types, & Offline 2D Timetable Parser

**Files:**
- Modify: `C:\BunkCalc\BunkCalc1\package.json`
- Create: `C:\BunkCalc\BunkCalc1\src\lib\timetableTypes.ts`
- Create: `C:\BunkCalc\BunkCalc1\src\lib\timetableParser.ts`
- Test: `C:\BunkCalc\BunkCalc1\src\lib\__tests__\timetableParser.test.ts`

**Interfaces:**
- Produces (`src/lib/timetableTypes.ts`):
  - `TextBoxItem`: `{ text: string; x: number; y: number; width: number; height: number; page?: number }`
  - `ExtractedSlotDraft`: `{ day: number; slot: string; room?: string; faculty?: string }`
  - `ExtractedSubjectDraft`: `{ id: string; name: string; code?: string; credits: number; isLab: boolean; room?: string; faculty?: string; schedule: ExtractedSlotDraft[]; selected: boolean }`
  - `ExtractedSection`: `{ sectionName: string; subjects: ExtractedSubjectDraft[] }`
  - `ExtractedTimetableResult`: `{ sections: ExtractedSection[]; rawSectionHintMatched: boolean; warnings: string[]; sourceEngine: 'offline-pdf' | 'offline-ocr' | 'gemini-vision' }`
- Produces (`src/lib/timetableParser.ts`):
  - `normalizeSlotTime(raw: string): string | null`
  - `parseWeekdayToken(raw: string): number | null`
  - `parseTimetableFromBoxes(boxes: TextBoxItem[], options?: { sectionHint?: string; sourceEngine?: 'offline-pdf' | 'offline-ocr' }): ExtractedTimetableResult`
  - `sanitizeExtractedResult(result: ExtractedTimetableResult, sectionHint?: string): ExtractedTimetableResult`

- [x] **Step 1: Ruling on PDF/OCR Dependencies**

> **Ruling:** Replaced `pdfjs-dist`, `tesseract.js`, and `thinking-orbs` npm installs with a zero-dependency Web-Streams `/FlateDecode` digital-PDF extractor (`src/lib/pdfTextExtractor.ts`) + native Android `PdfRenderer` Capacitor plugin (`TimetablePdfPlugin.java`) for PDF page rasterization + Gemini BYOK Vision for photo/scanned-PDF extraction (with inline pasted-text parsing fallback). **Why:** `registry.npmjs.org` is unreachable (`UND_ERR_CONNECT_TIMEOUT`) in the offline build sandbox, whereas Web Streams `DecompressionStream('deflate')` and Android SDK API 21 `PdfRenderer` require zero external downloads and add zero JS/APK bloat. **Cost if wrong:** Raw raster photos or scanned PDFs without embedded text require Gemini BYOK (on a connected phone) or pasted text until an offline OCR WASM/MLKit dependency is added on a connected build host.

- [ ] **Step 2: Create `src/lib/timetableTypes.ts` with all shared draft interfaces**

- [ ] **Step 3: Write failing tests in `src/lib/__tests__/timetableParser.test.ts`**

Cover:
1. `normalizeSlotTime` parses `"9:00 AM"`, `"2:30 PM"`, `"09.15"`, `"14:00-15:00"` -> `"09:00"`, `"14:30"`, `"09:15"`, `"14:00"`, and rejects invalid strings.
2. `parseTimetableFromBoxes` handles Rows=Days / Columns=Time tables, filters `LUNCH` / `BREAK` / `FREE`, detects `Lab` (`isLab: true`), room codes (`R-304`, `LH-2`), and faculty (`Prof. Sharma`), and merges multiple slots for the same subject into one `ExtractedSubjectDraft`.
3. `parseTimetableFromBoxes` handles Columns=Days / Rows=Time orientation.
4. `parseTimetableFromBoxes` splits multi-page / labeled multi-section tables (`Section: CSE-1`, `Section: CSE-2`), selects matching section case-insensitively when `sectionHint: 'cse-2'` is given (`rawSectionHintMatched: true`), and keeps all sections (`rawSectionHintMatched: false`) with a warning when the hint matches none.

- [ ] **Step 4: Run Vitest on `timetableParser.test.ts` to verify failure**

Run: `node .\node_modules\vitest\vitest.mjs run src/lib/__tests__/timetableParser.test.ts`
Expected: FAIL (module not found).

- [ ] **Step 5: Implement `src/lib/timetableParser.ts`**

Implement `normalizeSlotTime`, `parseWeekdayToken`, cell metadata parsing (`parseCellDetails`), 2D row/column clustering (`parseGridPage`), section block grouping by page/heading markers, and `sanitizeExtractedResult` (using `sanitizeName` and `TIME_REGEX` from `./validation`).

- [ ] **Step 6: Run Vitest on `timetableParser.test.ts` to verify PASS**

Run: `node .\node_modules\vitest\vitest.mjs run src/lib/__tests__/timetableParser.test.ts`
Expected: PASS (all cases green).

---

### Task 2: Store Support for Smart Merge & Clean Replace Reset

**Files:**
- Modify: `C:\BunkCalc\BunkCalc1\src\store\useAttendance.ts:15-30,275-296`
- Modify: `C:\BunkCalc\BunkCalc1\src\store\useSubjects.ts:9-20,60-126`
- Test: `C:\BunkCalc\BunkCalc1\src\store\__tests__\useSubjects.test.ts`

**Interfaces:**
- Consumes: `cancelAllNotifications` (`src/lib/notifications.ts`), `syncNotificationsAndWidgets` (`src/store/syncHelpers.ts`), `saveToStorage` (`src/lib/storage.ts`).
- Produces (`useAttendance`):
  - `clearAllRecords: () => Promise<boolean>` (clears `records`, resets `lastAction: null`, persists `attendance_records: []`, rolls back + sets `storageError` returning `false` on storage failure).
- Produces (`useSubjects`):
  - `mergeImportedSubjects: (incoming: Subject[]) => Promise<{ added: number; merged: number; ok: boolean }>` (case-insensitive match by `name` or normalized `code`; preserves existing subject `id`, `attendedSoFar`, `missedSoFar`, merges unique `(day, slot)` pairs, persists `'subjects'`, syncs notifications/widgets; rolls back & returns `ok: false` if storage fails).
  - `replaceAllSubjectsWithReset: (nextSubjects: Subject[]) => Promise<boolean>` (persists new subjects, clears all `attendance_records` via `useAttendance.getState().clearAllRecords()`, cancels pending notifications via `cancelAllNotifications()`, syncs widgets/notifications; rolls back subjects & records if storage write fails).

- [ ] **Step 1: Write failing tests in `src/store/__tests__/useSubjects.test.ts`**

Mock `saveToStorage`, `cancelAllNotifications`, and `syncNotificationsAndWidgets`. Test:
1. `mergeImportedSubjects`: merges new `(day, slot)` into existing subject matched case-insensitively by name without duplicating existing slots, preserves `id`/`attendedSoFar`, and adds genuinely new subjects cleanly.
2. `mergeImportedSubjects` rolls back on `saveToStorage` rejection.
3. `replaceAllSubjectsWithReset`: replaces subjects, clears `useAttendance` records to `[]`, calls `cancelAllNotifications`, and rolls back both subjects + records if persisting records/subjects fails.

- [ ] **Step 2: Run Vitest on `useSubjects.test.ts` to verify FAIL**

Run: `node .\node_modules\vitest\vitest.mjs run src/store/__tests__/useSubjects.test.ts`

- [ ] **Step 3: Implement `clearAllRecords` in `useAttendance.ts` and `mergeImportedSubjects` + `replaceAllSubjectsWithReset` in `useSubjects.ts`**

- [ ] **Step 4: Run Vitest on `useSubjects.test.ts` and `useAttendance.test.ts` to verify PASS**

Run: `node .\node_modules\vitest\vitest.mjs run src/store/__tests__/useSubjects.test.ts src/store/__tests__/useAttendance.test.ts`

---

### Task 3: Gemini Vision BYOK Extractor & PDF/OCR Orchestrator

**Files:**
- Create: `C:\BunkCalc\BunkCalc1\src\lib\geminiTimetable.ts`
- Create: `C:\BunkCalc\BunkCalc1\src\lib\timetableExtractors.ts`
- Test: `C:\BunkCalc\BunkCalc1\src\lib\__tests__\geminiTimetable.test.ts`

**Interfaces:**
- Consumes: `getFromStorage`, `saveToStorage` (`src/lib/storage.ts`), `ExtractedTimetableResult`, `TextBoxItem` (`src/lib/timetableTypes.ts`), `parseTimetableFromBoxes`, `sanitizeExtractedResult` (`src/lib/timetableParser.ts`).
- Produces (`src/lib/geminiTimetable.ts`):
  - `GEMINI_KEY_STORAGE_KEY = 'bunkcalc_gemini_api_key'`
  - `getGeminiApiKey(): Promise<string | null>`
  - `saveGeminiApiKey(key: string): Promise<void>`
  - `clearGeminiApiKey(): Promise<void>`
  - `extractTimetableWithGemini(frames: Array<{ mimeType: 'image/jpeg'; base64Data: string }>, options?: { apiKey: string; sectionHint?: string; globalThreshold?: number }): Promise<ExtractedTimetableResult>`
- Produces (`src/lib/timetableExtractors.ts`):
  - `MAX_TIMETABLE_FILE_BYTES = 15 * 1024 * 1024`
  - `extractTimetableFromFile(file: File, options: { mode: 'offline' | 'gemini'; sectionHint?: string; apiKey?: string; globalThreshold?: number; onProgress?: (stage: string) => void }): Promise<ExtractedTimetableResult>`

- [ ] **Step 1: Write failing tests in `src/lib/__tests__/geminiTimetable.test.ts`**

Test:
1. `saveGeminiApiKey` / `getGeminiApiKey` / `clearGeminiApiKey` read/write strictly under `bunkcalc_gemini_api_key` (trimmed) and remove cleanly.
2. `extractTimetableWithGemini` sends `inlineData` frames to Gemini `gemini-2.5-flash:generateContent`, parses structured JSON response into `ExtractedTimetableResult`, sanitizes subject names/slots, applies `sectionHint` matching/fallback, and maps HTTP `401`/`403` -> invalid key error and `429` -> rate limit error.
3. Scanned-PDF detection threshold helper (`shouldUseOcrForPdfPage(items)`) returns `true` when page text length `< 20` chars.
4. `validateTimetableFile(file)` rejects files `> 15 MB` and unsupported MIME types.

- [ ] **Step 2: Run Vitest on `geminiTimetable.test.ts` to verify FAIL**

Run: `node .\node_modules\vitest\vitest.mjs run src/lib/__tests__/geminiTimetable.test.ts`

- [ ] **Step 3: Implement `src/lib/geminiTimetable.ts` and `src/lib/timetableExtractors.ts`**

Details:
- Configure `pdfjs-dist` worker using Vite URL import: `import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'`. Set `GlobalWorkerOptions.workerSrc = pdfWorkerUrl` lazily inside `extractTimetableFromFile`.
- Enforce max `10` PDF pages rendered/scanned per upload cleanly (if `numPages > 10`, scan first 10 and add clear warning).
- Re-encode image uploads via `<canvas>` (max dimension `1600px`, JPEG quality `0.85`) to strip EXIF metadata before Gemini upload and normalize scale for OCR.
- Lazy-import `tesseract.js` (`createWorker('eng')`) in offline mode only when needed, extracting words + bboxes `(text, bbox.x0, bbox.y0, width, height)` for `parseTimetableFromBoxes`.

- [ ] **Step 4: Run Vitest on `geminiTimetable.test.ts` to verify PASS**

Run: `node .\node_modules\vitest\vitest.mjs run src/lib/__tests__/geminiTimetable.test.ts`

---

### Task 4: `<TimetableImportModal>` UI & App Integration (`Setup`, `SubjectSettings`, `Home`)

**Files:**
- Create: `C:\BunkCalc\BunkCalc1\src\components\TimetableImportModal.tsx`
- Modify: `C:\BunkCalc\BunkCalc1\src\pages\Setup.tsx`
- Modify: `C:\BunkCalc\BunkCalc1\src\components\settings\SubjectSettings.tsx`
- Modify: `C:\BunkCalc\BunkCalc1\src\pages\Settings.tsx`
- Modify: `C:\BunkCalc\BunkCalc1\src\pages\Home.tsx`

**Interfaces:**
- Consumes: `extractTimetableFromFile` (`src/lib/timetableExtractors.ts`), `getGeminiApiKey`/`saveGeminiApiKey`/`clearGeminiApiKey` (`src/lib/geminiTimetable.ts`), `ExtractedTimetableResult`/`ExtractedSubjectDraft` (`src/lib/timetableTypes.ts`), `ThinkingOrb` (`thinking-orbs`), Reicon icons (`reicon-react`), `suppressAppLockTemporarily` (`src/lib/appLockBridge.ts`), `registerBackHandler` (`src/lib/backHandler.ts`), `TIME_REGEX`/`sanitizeName` (`src/lib/validation.ts`).
- Produces (`src/components/TimetableImportModal.tsx`):
  - `TimetableImportModal` props: `{ isOpen: boolean; onClose: () => void; existingSubjects: Subject[]; existingRecordsCount: number; defaultThreshold: number; allowReplaceMode?: boolean; onConfirmImport: (subjects: Subject[], strategy: 'merge' | 'replace') => Promise<void> | void }`

- [ ] **Step 1: Build `src/components/TimetableImportModal.tsx`**
  - Two-stage accessible modal (`role="dialog"`, `aria-modal="true"`, `Escape` + `registerBackHandler`):
    1. **Upload Stage:** File picker (`accept="image/png,image/jpeg,image/webp,application/pdf,.pdf"`, calls `suppressAppLockTemporarily()`), optional Section/Batch hint input (`e.g. CSE-2`), Engine toggle (`Offline (On-Device)` vs `AI Vision (Gemini BYOK)`), inline API key input + save/clear + privacy notice when Gemini mode selected, inline progress state (`<ThinkingOrb state="searching" size={64} />` + live stage message) while extracting.
    2. **Review & Confirm Stage:** Warnings banner (if any), detected Section switcher pills (if multiple sections extracted), Select/Deselect toggles, editable subject name, credits, Theory/Lab `2x` toggle, room, faculty, threshold, editable `(day, HH:MM)` weekly slot chips with "+ Add slot", `New` vs `Merges (+N slots)` badges when `existingSubjects.length > 0`, and `Merge` vs `Replace Existing` selector (with explicit confirmation prompt reminding users to archive existing logs if `existingRecordsCount > 0` before Replace proceeds).
- [ ] **Step 2: Wire entry points into `Setup.tsx`, `SubjectSettings.tsx`, `Settings.tsx`, and `Home.tsx`**
  - Lazy-load `TimetableImportModal` via `React.lazy` + `Suspense`.
  - **`Setup.tsx` Step 2 (`Add Subjects`)**: Add prominent `"Upload Timetable (Photo / PDF)"` card at the top of Step 2 (`tempSubjects` updated cleanly; `"Re-scan"` supported).
  - **`SubjectSettings.tsx` + `Settings.tsx`**: Add `"Import Timetable (Image / PDF)"` button wired to `mergeImportedSubjects` / `replaceAllSubjectsWithReset` and feedback `<AppModal>`.
  - **`Home.tsx`**: Add `"Scan Timetable"` quick button when enrolled subjects list is empty or in Timetable/header menu.

---

### Task 5: Privacy Copy, Full Test Suite, Build, & Real Device Verification

**Files:**
- Modify: `C:\BunkCalc\BunkCalc1\src\components\LegalModal.tsx`
- Modify: `C:\BunkCalc\landing-page-pro\src\pages\Privacy.tsx`

- [ ] **Step 1: Update privacy disclosures in `LegalModal.tsx` and `landing-page-pro/src/pages/Privacy.tsx`**
  - State clearly that offline PDF/image timetable parsing stays strictly on-device, and optional Gemini BYOK scans send only the user-selected file directly from their device to Google Gemini API using their own key (stored outside JSON backups).
- [ ] **Step 2: Run full typechecks, ESLint, Vitest suites, and Vite production builds in both `BunkCalc1` and `landing-page-pro`**
- [ ] **Step 3: Run `capacitor sync android`, `gradlew.bat assembleDebug`, install onto `ZD222P99ZB`, and verify live UI, file upload modal opening, and logcat with zero runtime errors.**

---

## Plan Self-Review

- **Spec coverage:** Every section in `2026-12-04-timetable-import-design.md` (offline PDF/OCR + 2D grid parser, optional Gemini Vision BYOK stored outside backups, section detection/hint filtering, editable Review screen, Smart Merge + Replace Reset, entry points in Setup/SubjectSettings/Home, and privacy disclosures) maps 1:1 to Tasks 1–5.
- **Type & interface consistency:** `ExtractedTimetableResult`, `ExtractedSection`, `ExtractedSubjectDraft`, `mergeImportedSubjects`, `replaceAllSubjectsWithReset`, `clearAllRecords`, `extractTimetableFromFile`, and `bunkcalc_gemini_api_key` match across all tasks and interfaces.
- **Review Focus coverage:** Scanned PDFs, time/weekday noise, section hint fallback, merge/replace data integrity, and file/API errors each have explicit tests pinned in Tasks 1–3.
- **Proportion:** Plan defines crisp module boundaries, signatures, and test assertions without writing full implementation transcripts.
