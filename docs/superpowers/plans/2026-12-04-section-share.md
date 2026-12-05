# Classmate Section Share Implementation Plan

**Goal:** Enable offline section timetable sharing via QR code, `.bunkcalc` file, and `bunkcalc://import` deep links with zero AI calls for receiving classmates.

**Spec:** [2026-12-04-section-share-design.md](file:///C:/BunkCalc/BunkCalc1/docs/superpowers/specs/2026-12-04-section-share-design.md)

## Tasks
1. **Section Share Codec (`src/lib/sectionShare.ts`, `src/lib/timetableTypes.ts`)** — TDD unit tests (`src/lib/__tests__/sectionShare.test.ts`).
2. **ISO 18004 QR Matrix Encoder (`src/lib/qrEncoder.ts`)** — TDD unit tests (`src/lib/__tests__/qrEncoder.test.ts`).
3. **Share Modal (`src/components/ShareSectionModal.tsx`), Import/QR Scanner Updates (`TimetableImportModal.tsx`, `storage.ts`), Deep Links (`App.tsx`, `AndroidManifest.xml`), & App Entry Points (`Home.tsx`, `SubjectSettings.tsx`, `SyncSettings.tsx`, `Settings.tsx`)** — Plus full typecheck, lint, tests, APK build, and phone verification.
