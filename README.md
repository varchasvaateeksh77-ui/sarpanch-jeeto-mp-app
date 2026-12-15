# सरपंच जीतो — मध्य प्रदेश (Sarpanch Jeeto MP)

Full-stack Hindi-first election campaign, family-tree (**वंशावली**), and polling-booth electoral roll manager localized for **Madhya Pradesh (State Code `S12`: 55 Districts, 230 Assembly Constituencies, 72,036 Official ECI Polling Booths)**.

> **Handoff Notice for Incoming AI Agents / Engineers:** Read [`HANDOFF.md`](./HANDOFF.md) immediately after this README. It provides an unfiltered inventory of what is real and working, what is broken or incomplete, and **every single piece of data or UI that is synthesized, stubbed, or faked**.

---

## 1. System Architecture

The application runs in **two modes from the same React + Vite codebase**:

1. **Web Full-Stack Mode (Dev & Cloud Run)**:
   - Express (`server.ts`, port `3000`) mounts Vite middleware in dev (`NODE_ENV !== 'production'`) or serves `dist/` in production.
   - Provides REST endpoints (`/api/*`), live SSE campaign broadcast (`/api/live-stream`), and a server-side ECI portal proxy (`/api/eci/*`) with AES-256-GCM CAPTCHA decryption.
2. **Standalone Native Android APK Mode (`com.sarpanchjeeto.mp`)**:
   - Built via GitHub Actions (`.github/workflows/build-android-apk.yml`) without Gradle/Capacitor — uses Android SDK `aapt2`, `javac`, `d8`, `zipalign`, and `apksigner` (v1+v2+v3).
   - Packages `dist/*` inside `assets/www/` and serves them from a virtual HTTPS origin (`https://appassets.androidplatform.net/`) via `WebViewClient.shouldInterceptRequest`.
   - Exposes `window.AndroidEciBridge` (`MainActivity.java`) for native `HttpURLConnection` + Java AES-256-GCM CAPTCHA fetch/verify so the APK does not depend on a cloud proxy.

### Client-Side Dual-Tier Storage (`src/utils/portalStorageEngine.ts`)
- **Primary Tier (`IndexedDB` — `SarpanchJeetoPortalDB`)**: Stores per-Panchayat voter datasets (`verified_panchayats_v2`) and user campaign mutations (`campaign_overlays_v2` — leanings, turnout, voter tags, caste overrides, custom phone numbers) with FNV-1a checksum validation.
- **Fast Index Tier (`localStorage`)**: Lightweight receipt index (`sj_mp_portal_receipt_index_v2`) and active Panchayat pointer (`sj_mp_last_active_portal_gp_v1`).

---

## 2. Repository & File Map

```text
/
├── server.ts                            # Express backend + Vite middleware + SSE + ECI proxy + 20-point Pen-Test Shield
├── index.html                           # HTML entry (Hindi lang="hi", PWA manifest, meta tags)
├── package.json                         # Scripts: dev, start, build, lint, clean
├── firebase-applet-config.json          # Provisioned Firebase project & Firestore database ID
├── firebase-blueprint.json              # Firestore schema blueprint
├── firestore.rules                      # Default-deny Firestore security rules (users/{uid}, campaigns/{uid})
├── firestore.rules.test.ts              # Static audit test for Firestore rules
├── security_spec.md                     # Security specification for the 20 pen-test vectors
├── HANDOFF.md                           # Brutally honest status report: working vs broken vs faked
├── .github/workflows/
│   └── build-android-apk.yml            # CI workflow that builds, signs, and commits SarpanchJeeto-MP-v1.0.apk
├── data/
│   ├── eci_live_mp_all_booths.json.gz   # Compressed 55-district / 230-AC / 72,036-booth official ECI directory
│   ├── eci_live_mp_directory.json(.gz)  # District + AC summary directory
│   ├── live_campaign_state.json         # Server-side JSON file persistence for POST /api/write
│   └── verified_panchayats/             # Pre-cached compressed Panchayat JSON bundles + manifest.json
├── public/
│   ├── demo/
│   │   ├── eci_mp_all_booths.json       # Uncompressed 3.0 MB full 72,036-booth catalog (bundled into APK & Web)
│   │   ├── places.json                  # 55 MP districts, 252 blocks/janpads, 1,816 Gram Panchayats
│   │   ├── phulera.json                 # Default bundled Panchayat dataset (Mahodiya / Sehore, 3,640 voters)
│   │   ├── plans.json                   # Pricing plans metadata
│   │   └── live_samples.json            # Sample records
│   ├── releases/SarpanchJeeto-MP-v1.0.apk  # Downloadable APK served at /releases/SarpanchJeeto-MP-v1.0.apk
│   └── assets/aistudio/                 # 4 real ECI 2024 PDFs (AC 149 Berasia Parts 1-4) + walkthrough media
└── src/
    ├── App.tsx                          # Root shell, navigation router, state sync, CAPTCHA modal, Firebase auth
    ├── firebase.ts                      # Firebase Auth (Google popup) + Firestore profile/cleanup helpers
    ├── types/sarpanch.ts                # Core TypeScript models (PhuleraDataset, PersonNode, FamilyRaw, etc.)
    ├── components/
    │   ├── LandingScreen.tsx            # Entry landing screen
    │   ├── HomeDashboard.tsx            # Main candidate dashboard (tally, wards, quick tools)
    │   ├── ParivarListScreen.tsx        # Family-wise voter list + filters + Hindi/Hinglish search
    │   ├── FamilyDetailScreen.tsx       # Family detail + interactive Vanshavali (वंशावली) tree + voter tagging
    │   ├── BoothRollManagerScreen.tsx   # Multi-booth ECI roll manager (unlimited booths per GP, AC switcher)
    │   ├── ChunavFlowScreens.tsx        # New Election wizard (Sarpanch / Janpad / Zila / Ward)
    │   ├── ResultsAndStartScreen.tsx    # 55-district election result browser & GP activation
    │   ├── PollDayScreen.tsx            # Poll-day turnout tracker
    │   ├── SearchAndMakanScreens.tsx    # Global voter search + house-number explorer
    │   ├── JanenScreen.tsx              # Demographics, caste, age, ward & booth analytics
    │   ├── KaamAndChatScreens.tsx       # Daily work queue, escalated families, support chat, switcher sheet
    │   ├── TeamScreen.tsx               # Worker & ward assignment screen
    │   ├── MoreAndToolsScreens.tsx      # Plans, referral/UPI, Vansh/occasions, settings & tools
    │   ├── ParchiSlipModal.tsx          # Printable / shareable voter slip modal
    │   ├── ReaXrayPanel.tsx             # Debug / Audit studio (LLM Council, Pen-Test 20, API inspector)
    │   └── BottomTabBar.tsx             # Mobile bottom navigation bar
    └── utils/
        ├── electionEngine.ts            # Pure logic: Vanshavali tree builder, vote tallies, demographics, filtering
        ├── hindiSearch.ts               # Devanagari <-> Roman/Hinglish phonetic transliteration & matching
        ├── voiceSearch.ts               # Browser Web Speech API (`hi-IN`) voice search helper
        ├── eciDirectClient.ts           # 3-tier ECI CAPTCHA/booth client (Android Bridge -> Cloud Proxy -> Offline)
        ├── eciOfficialRollRegistry.ts   # Official AC 149 Parts 1-4 metadata/samples + dataset builder
        ├── eciPdfExtractor.ts           # Pure-TS binary PDF `/DCTDecode` JPEG extractor & 3x10 voter grid slicer
        ├── mpPanchayatGenerator.ts      # Deterministic regional MP Panchayat & family-tree synthesizer
        ├── portalStorageEngine.ts       # Dual-tier IndexedDB + localStorage persistence & FNV-1a checksums
        ├── penTestShield.ts             # Express middleware & pure guards for 20 web security attack vectors
        ├── llmCouncil.ts                # Deterministic 3-stage Karpathy-style audit engine + 16 self-checks
        ├── llmCouncil.test.ts           # 13 unit tests (core logic, ECI parity, search, isolation)
        ├── penTestShield.test.ts        # 21 unit tests (all 20 security guards + APK offline startup guard)
        └── electionEngine.test.ts       # Additional election engine unit tests
```

---

## 3. Quick Start & Commands

### Prerequisites
- Node.js 22+
- Dependencies installed (`npm install` / `bun install`)

### Environment Variables
See `.env.example`:
- `GEMINI_API_KEY` — Optional; note that **no live Gemini API calls are currently wired in `src/` or `server.ts`** (see `HANDOFF.md`).
- `APP_URL` — Public base URL when deployed (used for CORS / origin checks).
- `PORT` — Defaults to `3000` (required by AI Studio runtime).

### Common Commands
```bash
# Run full-stack dev server (Express + Vite middleware on http://localhost:3000)
npm run dev

# Production build (Vite client bundle -> dist/)
npm run build

# TypeScript typecheck (used as lint)
npm run lint

# Run all 35 primary unit & security tests
./node_modules/.bin/tsx --test src/utils/llmCouncil.test.ts src/utils/penTestShield.test.ts firestore.rules.test.ts

# Also run electionEngine standalone tests
./node_modules/.bin/tsx --test src/utils/electionEngine.test.ts
```

---

## 4. Key API Endpoints (`server.ts`)

| Method & Route | Purpose |
| :--- | :--- |
| `GET /api/campaign` | Returns current server campaign state (`data/live_campaign_state.json`) |
| `POST /api/write` | Applies mutations (leaning, turnout, tags, caste, worker assignments, GP switch) and broadcasts SSE |
| `GET /api/live-stream` | Server-Sent Events (SSE) stream protected by Origin/Sec-Fetch-Site hijack guard |
| `GET /api/eci/gp-portal-init` | Matches a GP to its District/AC/Booths (`S12`) and fetches a fresh decrypted ECI CAPTCHA |
| `GET /api/eci/ac-booths` | Returns full official booth list for a `districtCd` + `acNumber` |
| `GET /api/eci/live-captcha` | Fetches and AES-256-GCM decrypts an ECI `EROLL` CAPTCHA image |
| `GET /api/eci/live-voice-captcha/:captchaId` | Streams official ECI WAV audio CAPTCHA |
| `POST /api/eci/verify-and-fetch-gp` | Verifies CAPTCHA with ECI `generate-published-eroll`, builds dataset, returns receipt |
| `POST /api/eci/live-generate-eroll` | Direct ECI e-roll fileId request proxy |
| `POST /api/eci/live-epic-search` | Direct ECI national EPIC search proxy |
| `GET /api/eci/live-directory` | Returns ECI MP district/AC directory |
| `GET /api/verified-panchayats` | Lists pre-cached compressed verified Panchayat bundles |
| `GET /api/llm-council/audit` | Runs deterministic 16-check audit report |
| `GET /api/security/pentest-20-audit` | Returns status of the 20 security guards |
| `GET /releases/SarpanchJeeto-MP-v1.0.apk` | Streams the APK binary with `application/vnd.android.package-archive` |

---

## 5. External Repositories & Release Pipeline

- **App Repository**: `https://github.com/varchasvaateeksh77-ui/sarpanch-jeeto-mp-app`
  - Pushing to `main` triggers `.github/workflows/build-android-apk.yml`, which builds `dist/`, packages `assets/www/`, compiles `MainActivity.java`, signs `SarpanchJeeto-MP-v1.0.apk`, and commits it back to `main` with `[skip ci]`.
- **Companion Scraper Repository**: `https://github.com/varchasvaateeksh77-ui/sarpanch-jeeto-mp-scraper`
- **Credentials**: Never commit GitHub PATs, keystores, or API secrets into the workspace. Note that `.github/workflows/build-android-apk.yml` currently generates a fresh keystore per run (meaning Android will require uninstalling an older APK before installing a newly built one unless a persistent keystore secret is added).

---

## 6. Critical Rules for the Next AI Agent

1. **Do NOT use `Math.random()` in `src/` or `server.ts`** — `penTestShield.test.ts` Test #27 explicitly fails if `Math.random` appears anywhere in `src/` or `server.ts`. Use deterministic PRNGs or `crypto.getRandomValues` / `crypto.randomBytes`.
2. **Do NOT fetch `places.json` or `plans.json` at runtime in `App.tsx`** — `penTestShield.test.ts` Test #35 enforces that static JSON is imported directly so Android APK startup never fails offline.
3. **Always scope receipts & cached datasets by `gpId === activePanchayat.id`** — Otherwise downloaded booth rolls from one Panchayat bleed into another when switching Panchayats or receiving SSE broadcasts.
4. **Never leak AC 149 Sooraj Pura defaults to other Berasia GPs** — Only `sooraj-pura`, `umariya`, and `sindhouda` should auto-bind to `AC149_BERASIA_OFFICIAL_ROLL_PARTS[1..4]`.
5. **Keep `matchesSearchQuery` arguments typed as `(string | number | null | undefined)[]`** — Passing a raw string breaks `npm run lint` (`tsc --noEmit`).
6. **Never expose secrets in docs or code** — Keep tokens in environment/CI secrets only.
7. **Always run both `npm run build` and `npm run lint` + the 35-test suite before finishing any change.**
