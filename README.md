<div align="center">

# 📱 BunkCalc

### _Take Control of Your College Life._

[![Version](https://img.shields.io/badge/version-2.3.0-blue?style=for-the-badge)](https://github.com/PinecoXZ/BunkCalc_App)
[![Platform](https://img.shields.io/badge/platform-Android-3ddc84?style=for-the-badge&logo=android&logoColor=white)](https://github.com/PinecoXZ/BunkCalc_App)
[![React](https://img.shields.io/badge/React-19-61dafb?style=for-the-badge&logo=react&logoColor=white)](https://react.dev)
[![Capacitor](https://img.shields.io/badge/Capacitor-8-119eff?style=for-the-badge&logo=capacitor&logoColor=white)](https://capacitorjs.com)

The **local-first attendance tracker & bunk budget planner** built for university students.  
Track daily lectures & 2-hour labs, scan timetables or holiday calendars, share schedules offline via QR, and view live standing on Android home screen widgets.

</div>

---

## ✨ Key Features

- **1-Tap Attendance & 2-Hour Lab Blocks** — Quick Present/Absent/Cancelled marking with consecutive same-day lab slots automatically consolidated into single 2-hour blocks.
- **Smart Timetable & Holiday Scanning** — On-device PDF/text extraction plus optional AI photo scanning for class schedules and semester holiday calendars.
- **Offline Section Share (QR & `.bunkcalc`)** — Share an entire class section's timetable with classmates offline via QR code, deep link, or `.bunkcalc` file.
- **Native Android Home Screen Widgets** — Glanceable *Next Class* and *Overall Attendance* widgets synced automatically from app storage.
- **Privacy & Security First** — All attendance data stays on-device via Capacitor Preferences with Biometric unlock and salted PBKDF2-SHA256 PIN protection.

---

## 🏗️ Tech Stack

```text
Frontend       React 19 + TypeScript 6 + Tailwind CSS 4
State & Icons  Zustand 5 + Reicon React
Build & Test   Vite 8 + Vitest
Native Android Capacitor 8 + Custom Java Widgets & PDF Plugin
```

---

## 📂 Project Structure

```text
BunkCalc1/
├── android/app/          # Native Android Gradle project, widgets & plugins
├── public/version.json   # OTA release metadata (v2.3.0, versionCode 15)
├── src/
│   ├── components/       # Modals, scanner views, cards & settings panels
│   ├── pages/            # Home, Today, Calendar, Statistics, Settings
│   ├── store/            # Zustand stores (subjects, attendance, settings, updates)
│   └── lib/              # Attendance math, parsers, QR encoder & notifications
├── capacitor.config.ts
└── package.json
```

---

## 🚀 Getting Started

### Prerequisites

- **Node.js** ≥ 20 · **pnpm** ≥ 10 · **Java JDK 21** · **Android Studio / SDK**

### Commands

```bash
pnpm install              # Install dependencies
pnpm dev                  # Start Vite dev server
pnpm test                 # Run Vitest unit tests
pnpm lint                 # Run ESLint
pnpm build                # Typecheck & build production bundle
pnpm exec cap sync android # Sync web assets into Android project
```

To build a debug APK directly from `android/`:

```bash
cd android && ./gradlew assembleDebug
```

---

## 🔒 Privacy & Security

- **Zero Client Secrets:** AI image scans route through a keyless serverless proxy (`landing-page-pro/api/scan`); no API keys are embedded in the APK.
- **Local-First Storage:** Attendance logs, PIN hashes (salted PBKDF2-SHA256), and schedules live exclusively on-device (`allowBackup="false"`).

---

<div align="center">

`v2.3.0` (versionCode `15`) · Developed by [PinecoXZ](https://github.com/PinecoXZ)

</div>
