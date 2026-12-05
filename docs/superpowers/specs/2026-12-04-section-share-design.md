# Classmate Section Share (Zero-AI Instant Transfer) — Design Spec

**Date:** 2026-12-04  
**Scope:** `BunkCalc1` (web + Android Capacitor)

## 1. Goal
Allow one student to scan/enter a semester timetable once and share the sanitized course schedule (`name`, `code`, `credits`, `isLab`, `room`, `faculty`, weekly `day`/`HH:MM` slots, optional `sectionName`) offline via **QR Code**, **`.bunkcalc` file**, or **`bunkcalc://import` link** so classmates in the same section import it in one tap without manual entry or AI calls.

## 2. Privacy & Data Boundaries
- **Stripped export:** Never include `attendedSoFar`, `missedSoFar`, `attendance_records`, `appLockPin`, or `app_settings`.
- **Fresh identity on import:** Every imported subject gets new local UUIDs (`attendedSoFar: 0`, `missedSoFar: 0`).
- **Safe validation:** All decoded strings, times (`TIME_REGEX`), days (`0..6`), and credits (`1..10`) are sanitized and validated via `sanitizeExtractedResult` before entering Review UI.

## 3. Architecture
1. **Payload Codec (`src/lib/sectionShare.ts`):** Compact JSON schema deflated (`deflate-raw` via `CompressionStream` -> base64url, prefix `BUNK1:`) with plain base64url fallback (`BUNK0:`), share links (`bunkcalc://import?d=...`), and `.bunkcalc` JSON envelope support. Decodes directly to `ExtractedTimetableResult`.
2. **ISO 18004 QR Encoder (`src/lib/qrEncoder.ts`):** Zero-dependency TypeScript byte-mode QR matrix generator (Versions 1–20, EC-L/M, 8-mask penalty scoring) rendering SVG and Canvas PNG for instant mobile scanning and sharing.
3. **Share UI (`src/components/ShareSectionModal.tsx`):** Section label input, subject selection toggles, live scannable white-framed QR SVG, **Copy Link/Code**, **Share `.bunkcalc` File**, and **Share QR PNG**.
4. **Receive Flow (`TimetableImportModal.tsx`, `App.tsx`, `AndroidManifest.xml`):** Supports `bunkcalc://import?d=...` deep links, `.bunkcalc` uploads, offline QR detection (`BarcodeDetector` on live camera or uploaded QR photo before AI fallback), and pasting share codes/links—all landing in the existing **Review & Confirm** stage (`Merge` / `Replace`).
