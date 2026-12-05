# Hybrid Timetable Import (Image & PDF) — Design Document

**Date:** 2026-12-04  
**Scope:** Feature addition in `BunkCalc1` (with matching privacy disclosure updates in `BunkCalc1` LegalModal and `landing-page-pro` Privacy page)  
**Size:** Project (multi-module pipeline + UI flow + storage/settings + tests)

---

## 1. Intent & Why

Students currently enter every subject, credit count, lab flag, room, faculty name, and weekly `(day, HH:MM)` slot manually one by one in `Setup.tsx` (Step 2) or `SubjectModal.tsx`. Most colleges publish class schedules as **section-based timetable PDFs or screenshots/photos** containing 5–10 subjects across 20–30 weekly slots. Uploading an image or PDF and letting the app populate the entire timetable cuts setup from ~10 minutes of repetitive typing down to seconds, while keeping an editable review step so imperfect scans or electives can be tweaked cleanly.

---

## 2. Goals, Non-Goals & Anti-Goals

### Goals
- Support importing timetables from **Images** (`PNG`, `JPEG`, `WebP`) and **PDFs** (`application/pdf`, digital text or scanned pages) up to 15 MB.
- Support **multi-section timetables**: optionally accept a target Section/Batch hint before scanning, detect multiple sections when present in a sheet/PDF, and let the user pick their section cleanly.
- Extract structured `Subject` records matching `src/lib/types.ts`: `name`, `code` (optional), `credits` (inferred or editable default `3`), `isLab` (detected from `Lab` / `Practical` / `PR` keywords), `room`, `faculty`, `threshold` (default `settings.globalThreshold`), and deduplicated `schedule: ScheduleSlot[]` (`day: 0..6`, `slot: "HH:MM"`, per-slot `room`/`faculty`).
- **Hybrid execution:**
  1. **Offline On-Device Pipeline (Default, zero API key):** Extract positioned text items from digital PDFs (`pdfjs-dist`), run on-device OCR (`tesseract.js`) for images or image-only/scanned PDFs, and run a 2D bounding-box grid & heuristic parser.
  2. **Optional Gemini Vision BYOK Mode:** Allow users who want maximum accuracy on messy phone photos or complex merged-cell/multi-section sheets to enter their own personal Gemini API key and scan via Gemini (`generateContent` with strict JSON schema output).
- Always present an editable **Review & Confirm** step before committing changes to `tempSubjects` or `useSubjects`.
- Offer clear entry points in both **Onboarding (`Setup.tsx` Step 2)** and **Manage Subjects (`SubjectSettings.tsx`)** (plus a quick button from **Home** when adding/importing schedules).

### Non-Goals
- Running or hosting any proprietary backend server, proxy, or shared API key infrastructure.
- Auto-syncing with external college ERP portals (e.g., SAP/LMS logins).
- Importing historical attended/missed session counts or holiday calendars from a weekly timetable image (holidays already have `.ics` import in `HolidaySettings`).

### Anti-Goals
- Never ship a hidden or hardcoded API key in client bundles or APKs.
- Never silently overwrite existing enrolled subjects or attendance records without explicit user choice (`Merge` vs. `Replace Existing` confirmation).
- Never include the user's Gemini API key inside JSON backup exports (`exportAppState`).
- Never bundle ~15–20 MB of blocking JS/WASM into initial app startup (all PDF/OCR dependencies must load lazily only when the import modal is used).

---

## 3. Constraints

- **Zero-Backend Local-First Privacy (`LegalModal.tsx`, `Privacy.tsx`):** All offline processing stays strictly on-device. When optional BYOK Gemini Vision is enabled and invoked by the user, only that scan request goes directly from the device to `generativelanguage.googleapis.com`.
- **Android / Capacitor Environment:** File inputs must call `suppressAppLockTemporarily()` before opening the native file/gallery chooser so App Lock does not re-engage on activity resume. Image EXIF metadata should be stripped via Canvas re-encoding before any optional API upload.
- **Validation & TypeScript:** Project uses TypeScript `"strict": true` and `reicon-react` icon rules. All extracted slots and subject names must pass `sanitizeName`, `TIME_REGEX`, and day bounds (`0..6`) before saving.
- **APK Size & Bundle Performance:** Heavy parsers (`pdfjs-dist`, `tesseract.js`) must be code-split via dynamic `import()` so cold start stays unaffected.

---

## 4. Approaches Considered

| Approach | How It Works | Trade-offs | Verdict |
|---|---|---|---|
| **1. 100% Offline Only** | `pdfjs-dist` + `tesseract.js` + 2D grid heuristics locally on device | Preserves offline privacy with zero setup, but heuristic table reconstruction struggles with skewed photos, merged lab blocks, and unconventional multi-section layouts. Adds WASM/traineddata assets (~4–10 MB cached/bundled). | Rejected as sole option |
| **2. Cloud AI Vision Only (BYOK)** | User provides personal Gemini API key; app sends image/PDF directly to Gemini Vision | Highest accuracy on messy photos and complex multi-section layouts with tiny JS footprint, but blocks users who don't want to create an API key or have no internet. | Rejected as sole option |
| **3. Hybrid (Picked)** | **Default:** Local `pdfjs-dist` text + `tesseract.js` OCR + 2D bounding-box timetable parser. **Optional Boost:** User-provided Gemini API key for direct multimodal extraction. Both feed the exact same **Review & Pick Section** UI. | Zero-config offline import works out of the box for clean PDFs/screenshots; optional Gemini Vision solves hard real-world photos/multi-section sheets without adding any backend or APK bloat. Slightly more UI/orchestration surface, mitigated by a unified output schema and shared review component. | **Selected** |

---

## 5. Architecture & Data Flow

```
User picks Image or PDF (+ optional Section hint, e.g. "CSE-2")
   │
   ├── Mode = "Offline (On-Device)" [default]
   │      ├── PDF? ─▶ Lazy-load pdfjs-dist: extract (text, x, y, w, h, page)
   │      │            └─ If page yields < 20 chars (scanned PDF) ─▶ render page to Canvas ─▶ OCR path
   │      └── Image? ─▶ Downscale/normalize on Canvas ─▶ Lazy-load tesseract.js ─▶ extract words + bboxes
   │      ▼
   │   2D Bounding-Box Grid Parser (src/lib/timetableParser.ts)
   │      • Cluster Y lines & X columns; detect orientation (Days=Rows vs Days=Cols)
   │      • Detect time headers (9:00 AM, 09:00-09:50 -> normalized "09:00") & weekday tokens (Mon..Sun)
   │      • Detect section blocks / filter by optional Section hint
   │      • Normalize cell text into subjects, labs, rooms, faculty -> NormalizedDraft
   │
   └── Mode = "AI Vision (BYOK Gemini Key)" [opt-in]
          • Compress image (max 1600px JPEG via Canvas, strips EXIF) or PDF pages
          • Direct fetch to Gemini `gemini-2.5-flash` generateContent with JSON responseSchema
          • Parse & normalize response into the exact same NormalizedDraft
   │
   ▼
Sanitize & Validate (TIME_REGEX, day 0..6, sanitizeName, merge same-subject slots)
   │
   ▼
Editable Review & Confirm Sheet (TimetableReviewStep)
   • Pick Section (if >1 detected) or toggle "Show All"
   • Toggle subjects on/off (skip breaks, lunch, library, non-enrolled electives)
   • Edit name, credits, Theory/Lab toggle, room, faculty, threshold%, and individual (day, HH:MM) pills
   • Choose Import Strategy when subjects already exist: "Merge with Current Subjects" vs "Replace Existing Timetable"
   │
   ▼
Commit via Setup `setTempSubjects` OR `useSubjects` bulk store actions (`mergeImportedSubjects`, `replaceAllSubjectsWithReset`)
```

### Duplicate, Merge & Replace Behavior (Settled Design Calls)
- **Merge with Current Subjects (Default when enrolled subjects exist):** Matches existing enrolled subjects case-insensitively by `name` (or optional normalized `code`). Matched subjects keep their `id`, `attendedSoFar`, `missedSoFar`, and `attendance_records`, while newly imported non-duplicate `(day, slot)` schedule slots are merged in. Review UI clearly tags each subject as `New` or `Merges (+N slots)` so the user can toggle or edit before saving.
- **Replace Existing Timetable (Clean Reset with Confirmation):** Requires an explicit confirmation modal warning that replacing swaps out all current `subjects`, pending subject notifications, and existing `attendance_records` so no orphaned `"Deleted Subject"` logs remain (prompting users with existing logs to archive their semester first in **Data -> Archive Current Semester**).

### Key Module Responsibilities
1. **`src/lib/timetableTypes.ts`**: Shared internal draft types (`ExtractedTimetableResult`, `ExtractedSection`, `ExtractedSubjectDraft`) independent of extraction engine.
2. **`src/lib/timetableParser.ts`**: Pure TypeScript offline grid & text parser (testable in Node/Vitest without DOM/Canvas!). Handles:
   - Time normalization (`"9 AM"`, `"09.30"`, `"14:15-15:10"` -> `"09:00"`, `"09:30"`, `"14:15"`).
   - Weekday matching (`MON`/`Monday` -> `1`, ..., `SUN` -> `0`).
   - Noise filtering (`LUNCH`, `BREAK`, `RECESS`, `FREE`, `LIBRARY`, dashed/empty cells).
   - Multi-section detection (`Section: A`, `CSE-2`, `Batch B1`) and filtering.
   - Cell splitting into `subjectName`, `room`, `faculty`, `isLab`, and grouping identical subjects into deduplicated `ScheduleSlot[]`.
3. **`src/lib/timetableExtractors.ts`**: Browser/Capacitor orchestrator:
   - Reads uploaded `File`, enforces 15 MB cap, renders PDFs via `pdfjs-dist`, runs `tesseract.js` for image/scanned PDFs, or calls `geminiTimetableExtractor` when BYOK Gemini mode is active.
   - Reports progress steps (`"Reading PDF..."`, `"Recognizing text..."`, `"Building schedule..."`) to the UI.
4. **`src/lib/geminiTimetable.ts`**: Zero-dependency `fetch` client for Gemini `generateContent` using `responseMimeType: "application/json"`, strict validation, user-friendly HTTP error mapping (`401/403` invalid key, `429` rate limit, network error), and dedicated Capacitor Preferences helpers (`getGeminiApiKey`, `saveGeminiApiKey`, `clearGeminiApiKey`) stored under key `bunkcalc_gemini_api_key` (isolated from `app_settings` and JSON backups).
5. **`src/components/TimetableImportModal.tsx`**: Accessible modal (`role="dialog"`, `Escape` & `registerBackHandler`) containing:
   - Upload / Source card (File picker with `suppressAppLockTemporarily()`, optional Section input, Offline vs. Optional Gemini BYOK switcher + inline key management & privacy notice).
   - Loading / progress indicator (accessible spinner/status progress readout).
   - Editable Review UI (Section pills, subject cards with inline edits/slot add-remove, `New` / `Merges` badges, and Merge vs. Replace selector when called outside initial empty setup).
6. **`src/store/useSubjects.ts` & `src/store/useAttendance.ts`**:
   - Add `mergeImportedSubjects(subjects: Subject[])` to add new subjects and append unique `(day, slot)` entries onto matched existing subjects with rollback + notification/widget sync.
   - Add `replaceAllSubjectsWithReset(subjects: Subject[])` (coordinated with a new `clearAllRecords()` action on `useAttendance.ts` + `cancelAllNotifications()`) with atomic error rollback so replacing a timetable leaves zero orphaned attendance records.

---

## 6. Privacy & Documentation Alignment

- Update `BunkCalc1/src/components/LegalModal.tsx` and `landing-page-pro/src/pages/Privacy.tsx`:
  - Clarify that BunkCalc operates zero backend servers; offline PDF/image timetable scanning stays strictly on-device, and the optional Gemini BYOK mode sends scanned files directly from the user's device to Google Gemini API using their own key (stored locally outside exported backups).

---

## 7. Left to the Builder

- Exact PDF.js worker Vite bundling (`pdfjs-dist/build/pdf.worker.min.mjs?url`) and Tesseract.js worker/language asset path tuning for Android offline WebView compatibility (plus graceful fallback error messaging if offline OCR language data cannot be fetched on first offline run without cached assets).
- Specific heuristic thresholds for row/column clustering tolerances in `timetableParser.ts` and multi-page PDF chunking limits (e.g., max 10 pages scanned per upload so weak devices do not OOM).
- UI layout responsiveness matching BunkCalc's `.neu-card` / `.neu-inset` / `.neu-btn` tokens and `reicon-react` icons.
