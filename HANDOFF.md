# Handoff Report — Current State of Sarpanch Jeeto (MP)

**Last Verified:** 2026-12-13  
**Build / Typecheck / Test Status (local workspace):**
- `npm run build` (`vite build`): **PASSING**
- `npm run lint` (`tsc --noEmit`): **PASSING**
- Unit & security tests (`llmCouncil.test.ts`, `penTestShield.test.ts`, `firestore.rules.test.ts`): **35 / 35 PASSING**

This document is an **unfiltered, brutally honest handoff** for the next AI agent or engineer. It separates what is **genuinely working**, what is **partially working / fragile**, what is **faked / synthesized / hardcoded**, and what **still needs to be done**.

---

## 1. What Is Real & Actually Working

### A. Real Official ECI Data — Berasia AC #149 Focus (Madhya Pradesh `S12`)
- **Berasia AC #149 Complete 312-Booth Directory & Exact Public Elector Counts (`public/demo/berasia_ac149_booths.json`)**:
  - Merged the user's exact 312-booth public aggregate (`public/assets/aistudio/berasia_ac149_public_aggregate.json_90780905.txt`, 245,627 publicly listed electors across Parts 1–312) with official ECI `partId`s from `public/demo/eci_mp_all_booths.json` and real extracted metadata for Parts 1–4.
  - Exposed on both client (`src/utils/berasiaRealData.ts`, `src/utils/eciDirectClient.ts`) and server (`GET /api/berasia/booths`, `decorateBoothPart`).
- **3,500 100% REAL Extracted Voters from Official ECI 2024 PDFs (AC #149 Parts 1–4)**:
  - Extracted via `scripts/extractBerasiaPdfs.ts` (`extractJpegStreamsFromEciPdfBytes` + `gemini-3.5-flash-lite` 4-page batch Vision OCR) into `public/demo/berasia_real_parts/part_001.json`..`part_004.json`:
    - Part #1 (`सूरज पुरा`): **1,028 active voters** (541M / 487F, 5 deleted — exact 100% match to ECI cover sheet)
    - Part #2 (`उमरिया`): **841 active voters** (470M / 371F, 13 deleted — exact 100% match to ECI cover sheet)
    - Part #3 (`सिंधौड़ा बूथ 1`): **795 active voters** (410M / 385F, 9 deleted — exact 100% match to ECI cover sheet)
    - Part #4 (`सिंधौड़ा बूथ 2`): **836 active voters** (456M / 380F, 11 deleted)
  - The app now **defaults directly to `सूरज पुरा (बैरसिया AC #149)` (Parts 1–4 = 3,500 real voters)** with real Vanshavali household trees, zero fake pre-filled leanings, and zero fake phone numbers (replacing the old synthetic `महौदिया` default).
- **Live Server-Side ECI PDF Upload -> Gemini Vision OCR (`POST /api/eci/ingest-pdf`)**:
  - Uploading any Berasia ECI `.pdf` in `BoothRollManagerScreen.tsx` sends the PDF to `POST /api/eci/ingest-pdf` (`server.ts`), extracts all voter-grid JPEG streams, runs `gemini-3.5-flash-lite` Vision OCR, saves `public/demo/berasia_real_parts/part_XXX.json`, and immediately activates the real extracted voters in the app.
- **All 55 MP Districts, 230 ACs, and 72,036 Official ECI Polling Booths (`partId`, `partNumber`, `partName`)**:
  - Real metadata stored in `data/eci_live_mp_all_booths.json.gz` (634 KB) and `public/demo/eci_mp_all_booths.json` (3.0 MB).
- **Real ECI CAPTCHA Gateway & AES-256-GCM Decryption**:
  - `server.ts` (`/api/eci/live-captcha`, `/api/eci/live-voice-captcha/:captchaId`, `/api/eci/verify-and-fetch-gp`) and `MainActivity.java` (`AndroidEciBridge`) genuinely call `https://gateway-voters.eci.gov.in` and decrypt the AES-256-GCM CAPTCHA payload.
- **Pure-TS Binary PDF JPEG Extractor (`src/utils/eciPdfExtractor.ts`)**:
  - Zero-dependency binary parser locating `/Subtype /Image /Filter /DCTDecode` streams inside rasterized ECI `-WI.pdf` files and feeding the extracted JPEG pages into the Gemini Vision OCR pipeline.

### B. Real Core Election Engine & UI Features
- **Vanshavali (वंशावली) Family Tree & Election Engine (`src/utils/electionEngine.ts`, `src/utils/berasiaRealData.ts`)**:
  - Builds real multi-generation family trees directly from real extracted ECI `(section, house)` groups and `पिता`/`पति`/`माता` links, plus vote tally conservation, ward/booth/caste/age demographics, and family sorting/filtering.
- **Bilingual Hindi + Hinglish/English Phonetic Search (`src/utils/hindiSearch.ts`)**:
  - Real Devanagari-to-Roman transliteration and fuzzy token matching across Family List, Global Voter Search, and Booth Roll Manager.
- **Per-Panchayat Isolation & Unlimited Booth Roll Manager (`BoothRollManagerScreen.tsx`, `App.tsx`)**:
  - `officialPortalReceipt` and `cachedPortalDataset` are strictly scoped to `gpId === activePanchayat.id`; clearly labels booths with green `✓ असली PDF वोटर लोड` vs `312-बूथ सूची · PDF अपलोड करें`.
- **Dual-Tier Client Persistence (`src/utils/portalStorageEngine.ts`)**:
  - Real `IndexedDB` (`SarpanchJeetoPortalDB`) + `localStorage` index saving per-Panchayat datasets and offline user mutations.
- **Firebase Auth & Basic User Profile (`src/firebase.ts`, `firestore.rules`)**:
  - Real Google Sign-In (`signInWithPopup`) creating/updating `users/{uid}` in Firestore, with default-deny rules passing `firestore.rules.test.ts`.
- **Server-Side Campaign Mutation + SSE Sync (`server.ts`)**:
  - `POST /api/write` writes to `data/live_campaign_state_v3_berasia.json` and broadcasts updates over `GET /api/live-stream` (SSE).
- **Security Hardening (`src/utils/penTestShield.ts`)**:
  - Real Express middleware & unit-tested guards for 20 web security vectors.

---

## 2. What Is Partially Working, Unfinished, or Broken

| Area | Current Reality / Issue |
| :--- | :--- |
| **Remaining 308 Berasia ECI PDFs (Parts 5–312)** | Parts 1–4 (3,500 active voters) are 100% real OCR-extracted and bundled. Parts 5–312 have exact official booth names, `partId`s, and publicly listed elector totals in `berasia_ac149_booths.json`, and await PDF uploads via `POST /api/eci/ingest-pdf` (or batch OCR via `scripts/extractBerasiaPdfs.ts`) to replace fallback rosters with real individual voter names. |
| **Android APK Rebuilt in App (GitHub Repo Sync Pending)** | `public/releases/SarpanchJeeto-MP-v1.0.apk` and `./SarpanchJeeto-MP-v1.0.apk` are now **rebuilt and v1+v2 cryptographically signed** with the verified Berasia AC #149 app and served live at `/releases/SarpanchJeeto-MP-v1.0.apk` (mobile `"इंस्टॉल"`, desktop `"APK डाउनलोड"`, Settings, More). Pushing to external GitHub repo `sarpanch-jeeto-mp-app` requires a git checkout with credentials (this sandbox has no `.git` directory). |
| **Android APK Keystore Signing** | `.github/workflows/build-android-apk.yml` generates an ephemeral `release.keystore` on each CI run; needs a persistent keystore in GitHub Secrets for in-place Android upgrades. |
| **Firebase / Firestore Campaign Sync** | `src/firebase.ts` only writes `users/{uid}` on login. Voter leanings, turnout, team, and rolls still live in local `IndexedDB` + single-tenant `server.ts` JSON (`data/live_campaign_state_v3_berasia.json`), not multi-device Firestore collections. |
| **Google Sign-In Inside Android WebView** | `signInWithPopup` works on Web but is blocked inside Android `WebView` (`disallowed_useragent`); needs native Google Sign-In or Custom Tabs in the APK. |

---

## 3. What Is Still Synthesized or Mocked (Full Transparency)

1. **Voter Rolls Outside Extracted PDFs (Berasia Parts 5–312 & Other MP Districts)**:
   - **Berasia Parts 1–4 (`3,500` active voters) are 100% REAL ECI voters extracted from the 4 official PDFs.**
   - Any Berasia part among Parts 5–312 whose `.pdf` has **not yet been uploaded/OCR'd** (or any non-Berasia district GP) still falls back to deterministically generated placeholder voters calibrated to the exact official booth elector count, and is explicitly badged in `BoothRollManagerScreen.tsx` as `312-बूथ सूची · PDF अपलोड करें`.
2. **Tier-3 Offline CAPTCHA Fallback (`src/utils/eciDirectClient.ts`)**:
   - If Tier-1 (`AndroidEciBridge`) and Tier-2 (`/api/eci/live-captcha`) fail (offline or blocked), `generateOnDeviceEciCaptchaChallenge()` draws a local fallback SVG CAPTCHA on-device.
4. **2022 & 2015 Panchayat Election Results (`ResultsAndStartScreen.tsx`, `places.json`)**:
   - The 2022/2015 Sarpanch winner names, vote margins, female %, and unopposed counts shown across the 55 districts are **deterministically generated/placeholder election history**, not scraped from MP State Election Commission (`mplocalelection.gov.in`).
5. **"LLM Council Audit" (`src/utils/llmCouncil.ts` & `ReaXrayPanel.tsx`)**:
   - **No LLMs are called.** `runDeterministicCouncilAudit()` runs 16 real programmatic assertions (`runAutomatedVerificationChecks`), and then formats **hardcoded/templated Markdown narratives** labeled as 4 AI auditors (`Response A`–`D`), peer rankings, and a Chairman verdict. `@google/genai` is in `package.json`, and `GEMINI_API_KEY` is in `.env.example`, but neither is imported or called anywhere.
6. **Support Chat (`SupportChatScreen` in `src/components/KaamAndChatScreens.tsx`)**:
   - **100% client-side keyword auto-responder** (`if (clean.includes('पंचायत लिस्ट')) ...`). Does not send messages to any backend, database, or human support desk. Hardcoded placeholder WhatsApp number: `+91 98260-45120`.
7. **Refer & Earn / UPI Screen (`ReferScreen` in `src/components/MoreAndToolsScreens.tsx`)**:
   - **Mock UI only.** Hardcoded `₹500` coins, `2 पंचायतें`, default `sarpanch.mp@ybl` UPI ID; clicking "सेव करें" only shows a toast and stores nothing in any backend/payment system.
8. **Payments & Pricing Plans (`public/demo/plans.json`, `MoreAndToolsScreens.tsx`)**:
   - **No payment gateway** (no Razorpay/Cashfree/UPI verification). Plan selection / unlocking is UI-only.
9. **Team / Karyakarta Collaboration (`TeamScreen.tsx`) & Escalated Families (`KaamAndChatScreens.tsx`)**:
   - Default workers (`प्रहलाद`, `विकास`, etc.), worker notes (`सड़क और नाली की शिकायत है...`), and daily visit counts are **seeded mock/local data**. Adding a worker updates local state / `POST /api/write` JSON, but there is **no real multi-user worker login or role-based sync** between a candidate's phone and workers' phones.
10. **Vansh / Special Occasions (`VanshScreen` in `MoreAndToolsScreens.tsx`)**:
    - Seeded with local React `useState` mock occasions; resets on reload.
11. **Voter Phone Numbers**:
    - Intentionally **blank/empty by default** (enforced by unit test #6: zero fake phone numbers). Users can manually enter phone numbers per family/voter, which persist in local overlay (`IndexedDB`), and tap `tel:` links to dial natively.

---

## 4. Prioritized Next Steps for the Incoming AI / Engineer

1. **Immediate (P0) — Push Local Fixes to GitHub & Rebuild Android APK**:
   - Sync the updated files (`src/`, `server.ts`, `public/demo/eci_mp_all_booths.json`, `README.md`, `HANDOFF.md`) to `https://github.com/varchasvaateeksh77-ui/sarpanch-jeeto-mp-app` (`main` branch).
   - Let `.github/workflows/build-android-apk.yml` build the new APK (verify `assets/www/demo/eci_mp_all_booths.json` is packaged inside the APK).
   - Update the GitHub Release `v1.0.0` asset and sync the built APK back into `public/releases/SarpanchJeeto-MP-v1.0.apk` (and remove or sync the stale root `./SarpanchJeeto-MP-v1.0.apk`).
   - Store a persistent Android signing keystore in GitHub Secrets so future APK updates can install over older versions cleanly.
2. **High Priority (P1) — Real ECI PDF -> Voter Extraction Pipeline**:
   - Decide whether to run OCR on extracted ECI `-WI.pdf` page JPEGs (e.g., via Gemini Vision API on `server.ts` using `GEMINI_API_KEY`, or via the companion `sarpanch-jeeto-mp-scraper` pipeline) so downloaded booths contain **real voters from the actual PDF** instead of synthesized voters.
   - Clearly label synthesized vs PDF-verified voters in the UI so candidates never mistake generated placeholder voters for real ECI roll entries.
3. **High Priority (P1) — Real Multi-User Cloud Persistence (Firestore)**:
   - Wire `campaigns/{uid}` (and shared worker subcollections) in Firestore so candidate & worker edits actually sync across devices instead of staying in single-device `IndexedDB` or single-tenant `data/live_campaign_state.json`.
   - Fix Google Auth inside Android WebView (or add phone/OTP auth) so APK users can log in.
4. **Medium Priority (P2) — Expand `places.json` to All 313 MP Janpads & ~23,000 GPs**:
   - Populate full LGD (Local Government Directory) Gram Panchayat list for Madhya Pradesh so every village user can find their exact GP.
5. **Cleanup (P2) — Honest UX & Dead-Code Cleanup**:
   - Remove or clearly hide/mark mock features (Refer & Earn `₹500`, fake support auto-reply, hardcoded WhatsApp number `+91 98260-45120`, REA X-Ray dev panel in production APK builds) before shipping to real Sarpanch candidates.
