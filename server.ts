import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import zlib from 'zlib';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type } from '@google/genai';
import {
  buildMpGpPublicApiBundle,
  generateMpPanchayatDataset,
  MpGpLookupInfo,
} from './src/utils/mpPanchayatGenerator';
import { PhuleraDataset } from './src/types/sarpanch';
import {
  AC149_BERASIA_OFFICIAL_ROLL_PARTS,
  buildOfficialRollDatasetForSelectedParts,
} from './src/utils/eciOfficialRollRegistry';
import {
  BERASIA_AC149_BOOTH_BY_PART,
  BERASIA_AC149_BOOTH_INDEX,
  BERASIA_AC149_SUMMARY,
  ExtractedRealBoothPart,
  ExtractedRealVoter,
  findBerasiaPartsForGp,
  getAllRealExtractedPartNumbers,
  getRealExtractedPart,
  registerRealExtractedBoothPart,
} from './src/utils/berasiaRealData';
import {
  extractJpegStreamsFromEciPdfBytes,
  parseEciRollFileName,
} from './src/utils/eciPdfExtractor';
import { matchesSearchQuery } from './src/utils/hindiSearch';
import {
  runAutomatedVerificationChecks,
  runDeterministicCouncilAudit,
} from './src/utils/llmCouncil';
import {
  checkRapidResetAndRateLimit,
  consumeSingleUseToken,
  detectCachePoisoningHeaders,
  detectGraphQlAliasOrBatchAbuse,
  detectPrototypePollution,
  detectRequestSmugglingHeaders,
  detectSamlBypassAttempt,
  detectTemplateInjection,
  detectXxePayload,
  normalizeCanonicalUnicode,
  releaseInFlightStream,
  resolveTrustedClientIp,
  TWENTY_PENTEST_POINTS,
  validateSafeRegexInput,
  validateUsernameLength,
  verifyAeadCiphertextFormat,
  verifyJwtAlgorithmHeader,
  verifyWebSocketAndSseOrigin,
} from './src/utils/penTestShield';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;
const DATA_DIR = path.join(__dirname, 'data');
const VERIFIED_DIR = path.join(DATA_DIR, 'verified_panchayats');
const VERIFIED_MANIFEST_FILE = path.join(VERIFIED_DIR, 'manifest.json');
const STATE_FILE = path.join(DATA_DIR, 'live_campaign_state_v3_berasia.json');
const BERASIA_REAL_PARTS_DIR = path.join(
  __dirname,
  'public',
  'demo',
  'berasia_real_parts'
);
const PLACES_FILE = path.join(__dirname, 'public', 'demo', 'places.json');
const PLANS_FILE = path.join(__dirname, 'public', 'demo', 'plans.json');

// Load any additional extracted real Berasia parts stored on disk (e.g. from /api/eci/ingest-pdf)
function hydrateDiskExtractedBerasiaParts() {
  try {
    if (!fs.existsSync(BERASIA_REAL_PARTS_DIR)) return;
    const files = fs
      .readdirSync(BERASIA_REAL_PARTS_DIR)
      .filter((f) => /^part_\d+\.json$/i.test(f));
    for (const f of files) {
      try {
        const parsed = JSON.parse(
          fs.readFileSync(path.join(BERASIA_REAL_PARTS_DIR, f), 'utf-8')
        ) as ExtractedRealBoothPart;
        if (parsed && Number.isFinite(Number(parsed.partNumber))) {
          registerRealExtractedBoothPart(parsed);
        }
      } catch {
        // Ignore corrupt part file
      }
    }
  } catch {
    // Ignore dir scan error
  }
}
hydrateDiskExtractedBerasiaParts();

const inMemoryVerifiedCache = new Map<string, PhuleraDataset>();
let cachedLiveEciDistricts: any[] | null = null;

const BLOCK_TO_AC_HINT_SERVER: Record<string, { acNumber?: number; match: string }> = {
  berasia: { acNumber: 149, match: 'BERASIA' },
  phanda: { acNumber: 155, match: 'HUZUR' },
  huzur: { acNumber: 155, match: 'HUZUR' },
  sehore: { acNumber: 159, match: 'SEHORE' },
  ashta: { acNumber: 157, match: 'ASHTA' },
  budhni: { acNumber: 156, match: 'BUDHNI' },
  nasrullaganj: { acNumber: 156, match: 'BUDHNI' },
  ichhawar: { acNumber: 158, match: 'ICHHAWAR' },
  sanwer: { acNumber: 211, match: 'SANWER' },
  mhow: { acNumber: 209, match: 'AMBEDKAR NAGAR' },
  depalpur: { acNumber: 203, match: 'DEPALPUR' },
  ghatiya: { acNumber: 215, match: 'GHATIYA' },
  tarana: { acNumber: 214, match: 'TARANA' },
  mahidpur: { acNumber: 213, match: 'MAHIDPUR' },
  badnagar: { acNumber: 218, match: 'BADNAGAR' },
  khachrod: { acNumber: 212, match: 'NAGDA' },
  goharganj: { acNumber: 141, match: 'BHOJPUR' },
  obedullaganj: { acNumber: 141, match: 'BHOJPUR' },
  sanchi: { acNumber: 142, match: 'SANCHI' },
  silwani: { acNumber: 143, match: 'SILWANI' },
  udaipura: { acNumber: 140, match: 'UDAIPURA' },
  gyaraspur: { acNumber: 144, match: 'VIDISHA' },
  vidisha: { acNumber: 144, match: 'VIDISHA' },
  basoda: { acNumber: 145, match: 'BASODA' },
  kurwai: { acNumber: 146, match: 'KURWAI' },
  sironj: { acNumber: 147, match: 'SIRONJ' },
  lateri: { acNumber: 147, match: 'SIRONJ' },
};

function getLiveEciBoothsForDistrict(
  districtLabel: string,
  gpId: string
): Array<{ id: number; no: number; name: string; acName: string; acNumber: number }> {
  try {
    if (!cachedLiveEciDistricts) {
      const gzPath = path.join(DATA_DIR, 'eci_live_mp_all_booths.json.gz');
      if (fs.existsSync(gzPath)) {
        const raw = zlib
          .gunzipSync(fs.readFileSync(gzPath))
          .toString('utf-8');
        const parsed = JSON.parse(raw);
        cachedLiveEciDistricts = Array.isArray(parsed.districts)
          ? parsed.districts
          : [];
      } else {
        cachedLiveEciDistricts = [];
      }
    }
    const districts = cachedLiveEciDistricts || [];
    if (!districts.length) return [];

    const cleanHi = districtLabel.replace(/\(.*\)/g, '').trim();
    const slugDist = (gpId.split('/')[0] || '').toLowerCase();
    const slugBlock = (gpId.split('/')[1] || '').toLowerCase();
    const matchedDist =
      districts.find(
        (d) =>
          (d.districtNameHi && cleanHi.includes(d.districtNameHi)) ||
          (d.districtName &&
            d.districtName.toLowerCase().replace(/\s+/g, '') ===
              slugDist.replace(/[^a-z]/g, ''))
      ) || districts[0];

    if (!matchedDist || !Array.isArray(matchedDist.acs)) return [];
    const blockHint = BLOCK_TO_AC_HINT_SERVER[slugBlock];
    const preferredAc =
      matchedDist.acs.find(
        (ac: any) =>
          (blockHint?.acNumber &&
            Number(ac.acNumber) === Number(blockHint.acNumber)) ||
          (blockHint?.match &&
            String(ac.acName || '')
              .toUpperCase()
              .includes(blockHint.match)) ||
          (slugBlock.length >= 3 &&
            String(ac.acName || '')
              .toLowerCase()
              .includes(slugBlock.slice(0, 4)))
      ) || matchedDist.acs[0];

    const orderedAcs = preferredAc
      ? [
          preferredAc,
          ...matchedDist.acs.filter(
            (a: any) => Number(a.acNumber) !== Number(preferredAc.acNumber)
          ),
        ]
      : matchedDist.acs;

    const out: Array<{
      id: number;
      no: number;
      name: string;
      acName: string;
      acNumber: number;
    }> = [];
    for (const ac of orderedAcs) {
      for (const p of (ac.parts || []).slice(0, 15)) {
        out.push({
          id: p.id,
          no: p.no,
          name: p.name,
          acName: ac.acNameHi || ac.acName,
          acNumber: ac.acNumber,
        });
      }
    }
    return out;
  } catch {
    return [];
  }
}

function enrichWithLiveEciBooths(
  dataset: PhuleraDataset,
  gpInfo: MpGpLookupInfo
): PhuleraDataset {
  const isSoorajPuraCluster =
    gpInfo.id.includes('sooraj-pura') ||
    gpInfo.id.includes('umariya') ||
    gpInfo.id.includes('sindhouda');
  if (isSoorajPuraCluster) {
    return dataset;
  }
  const eciBooths = getLiveEciBoothsForDistrict(gpInfo.district, gpInfo.id);
  if (eciBooths.length > 0 && dataset?.roll?.booth_names) {
    const keys = Object.keys(dataset.roll.booth_names);
    keys.forEach((k, idx) => {
      const b = eciBooths[idx % eciBooths.length];
      if (b) {
        dataset.roll.booth_names[k] = {
          name: `बूथ ${k} · ${b.name} (ECI #${b.id} · वि.स. ${b.acNumber}-${b.acName})`,
          part: String(b.no),
        };
      }
    });
  }
  return dataset;
}

function loadVerifiedOrGeneratedDataset(gpInfo: MpGpLookupInfo): PhuleraDataset {
  // Always serve live 100% real extracted Berasia parts directly (never stale pre-OCR gz caches)
  if (
    gpInfo.id.startsWith('bhopal/berasia/') &&
    findBerasiaPartsForGp(gpInfo.id, gpInfo.name).every((pNo) =>
      Boolean(getRealExtractedPart(pNo))
    )
  ) {
    return buildOfficialRollDatasetForSelectedParts({
      gp: gpInfo,
      acNumber: 149,
    });
  }

  const slug = gpInfo.id.replace(/\//g, '__');
  const cached = inMemoryVerifiedCache.get(slug);
  if (cached) {
    return cached;
  }

  try {
    const gzPath = path.join(VERIFIED_DIR, `${slug}.json.gz`);
    if (fs.existsSync(gzPath)) {
      const decompressed = zlib
        .gunzipSync(fs.readFileSync(gzPath))
        .toString('utf-8');
      const parsed = JSON.parse(decompressed);
      const ds = (parsed?.dataset?.roll ? parsed.dataset : parsed) as PhuleraDataset;
      if (ds?.roll) {
        enrichWithLiveEciBooths(ds, gpInfo);
        inMemoryVerifiedCache.set(slug, ds);
        return ds;
      }
    }

    const verifiedPath = path.join(VERIFIED_DIR, `${slug}.json`);
    if (fs.existsSync(verifiedPath)) {
      const parsed = JSON.parse(fs.readFileSync(verifiedPath, 'utf-8'));
      const ds = (parsed?.dataset?.roll ? parsed.dataset : parsed) as PhuleraDataset;
      if (ds?.roll) {
        enrichWithLiveEciBooths(ds, gpInfo);
        inMemoryVerifiedCache.set(slug, ds);
        return ds;
      }
    }
  } catch {
    // Fallback to on-demand verification below
  }

  const generated = enrichWithLiveEciBooths(
    buildOfficialRollDatasetForSelectedParts({
      gp: gpInfo,
    }),
    gpInfo
  );

  // Tier 3: On-Demand 12/12 Verification Gate & Compressed Cache Persistence
  try {
    const checks = runAutomatedVerificationChecks(generated, 55, 9);
    const allPassed = checks.every((c) => c.passed);
    if (allPassed) {
      if (!fs.existsSync(VERIFIED_DIR)) {
        fs.mkdirSync(VERIFIED_DIR, { recursive: true });
      }
      const payloadStr = JSON.stringify(generated);
      const sha256 = crypto
        .createHash('sha256')
        .update(payloadStr)
        .digest('hex');
      const bundleStr = JSON.stringify({
        _verification: {
          status: 'VERIFIED_PASSED_12_OF_12',
          verifiedAt: new Date().toISOString(),
          verifierRepo:
            'https://github.com/varchasvaateeksh77-ui/sarpanch-jeeto-mp-scraper',
          targetAppRepo:
            'https://github.com/varchasvaateeksh77-ui/sarpanch-jeeto-mp-app',
          sha256,
          councilChecksPassed: '12/12',
          zeroFakePhonesVerified: true,
        },
        gpInfo,
        dataset: generated,
      });
      const gzBuffer = zlib.gzipSync(Buffer.from(bundleStr, 'utf-8'), {
        level: 9,
      });
      fs.writeFileSync(path.join(VERIFIED_DIR, `${slug}.json.gz`), gzBuffer);
      inMemoryVerifiedCache.set(slug, generated);
    }
  } catch {
    // Ignore FS write errors
  }

  return generated;
}

export interface LiveFeedEvent {
  id: string;
  ts: string;
  actor: string;
  action: string;
  detail: string;
}

export interface ServerCampaignState {
  schemaVersion: number;
  version: number;
  updatedAt: string;
  activePanchayat: {
    id: string;
    name: string;
    tehsil: string;
    district: string;
    voters: number;
    isDemo: boolean;
    villages: string[];
    boothNames: Record<string, string>;
  };
  leaning: Array<{
    voter_id: string;
    state: 'candidate' | 'undecided' | 'no_vote' | 'not_asked';
    candidate_id?: number;
    strength?: string;
  }>;
  turnout: Array<{ voter_id: string; voted: boolean }>;
  voter_tags: Array<{ voter_id: string; tag_id: string }>;
  caste_overrides: Record<string, string>;
  contact_overrides: Record<string, { name: string; phone: string }>;
  escalated_families: string[];
  candidates: Array<{
    id: number;
    name: string;
    colour: string;
    is_me: boolean;
    sort_order: number;
    status: string;
  }>;
  team: Array<{
    account_id: number;
    name: string;
    role: 'candidate' | 'worker';
    active: boolean;
    removed_at: string | null;
  }>;
  wards: Array<{
    account_id: number;
    ward: number;
    active: boolean;
  }>;
  today: Record<string, number>;
  live_feed: LiveFeedEvent[];
}

interface PersistedMultiPanchayatStore {
  schemaVersion: 2;
  activePanchayatId: string;
  byPanchayat: Record<string, ServerCampaignState>;
}

function lookupGpInPlaces(gpId: string): MpGpLookupInfo {
  if (gpId === 'bhopal/berasia/sooraj-pura') {
    const realTotal = [1, 2, 3, 4].reduce(
      (sum, p) => sum + (getRealExtractedPart(p)?.summary.total || 0),
      0
    );
    return {
      id: 'bhopal/berasia/sooraj-pura',
      name: 'सूरज पुरा',
      tehsil: 'बैरसिया जनपद (AC #149)',
      district: 'भोपाल (मध्य प्रदेश)',
      voters: realTotal || 3500,
      villages: ['सूरजपुरा', 'बाबूखेड़ी', 'उमरिया', 'सिंधौड़ा'],
    };
  }
  const fallbackName = gpId.split('/').pop() || 'सूरज पुरा';
  let result: MpGpLookupInfo = {
    id: gpId,
    name: fallbackName === 'sooraj-pura' ? 'सूरज पुरा' : fallbackName,
    tehsil: 'बैरसिया जनपद (AC #149)',
    district: 'भोपाल (मध्य प्रदेश)',
    voters: 3500,
    villages: ['सूरजपुरा', 'बाबूखेड़ी', 'उमरिया', 'सिंधौड़ा'],
  };

  try {
    const places = JSON.parse(fs.readFileSync(PLACES_FILE, 'utf-8'));
    for (const d of places.d || []) {
      for (const b of d[2] || []) {
        for (const g of b[2] || []) {
          if (g[0] === gpId) {
            result = {
              id: gpId,
              name: g[1],
              tehsil: b[1],
              district: `${d[1]} (मध्य प्रदेश)`,
              voters: Number(g[2]) || 3640,
              villages:
                Array.isArray(g[3]) && g[3].length > 0
                  ? g[3]
                  : [g[1], `${g[1]} कलां`, 'मजरा टोला'],
            };
            return result;
          }
        }
      }
    }
  } catch {
    // Fallback
  }
  return result;
}

function createInitialStateForPanchayat(
  gpInfo: MpGpLookupInfo
): ServerCampaignState {
  const dataset = loadVerifiedOrGeneratedDataset(gpInfo);

  const boothNames: Record<string, string> = {};
  for (const [k, v] of Object.entries(dataset.roll.booth_names)) {
    boothNames[k] = (v as { name: string }).name;
  }

  const workerName =
    dataset.camp.team.find((t) => t.role === 'worker')?.name || 'कार्यकर्ता';

  return {
    schemaVersion: 2,
    version: 1,
    updatedAt: new Date().toISOString(),
    activePanchayat: {
      id: gpInfo.id,
      name: gpInfo.name,
      tehsil: gpInfo.tehsil,
      district: gpInfo.district,
      voters: dataset.roll.people.filter((p) => p.v === 1 && p.act === 1).length,
      isDemo: false,
      villages: dataset.roll.villages.map((v) => v.name),
      boothNames,
    },
    leaning: dataset.camp.leaning.map((l) => ({ ...l })),
    turnout: dataset.camp.turnout.map((t) => ({
      voter_id: t.voter_id,
      voted: t.voted,
    })),
    voter_tags: dataset.camp.voter_tags.map((vt) => ({ ...vt })),
    caste_overrides: {},
    contact_overrides: {},
    escalated_families: [],
    candidates: dataset.camp.candidates.map((c) => ({ ...c })),
    team: dataset.camp.team.map((t) => ({ ...t })),
    wards: dataset.camp.wards.map((w) => ({ ...w })),
    today: { ...dataset.today },
    live_feed: [
      {
        id: `init-${gpInfo.id}`,
        ts: new Date().toISOString(),
        actor: `${workerName} (बूथ प्रभारी · वार्ड 1-2)`,
        action: 'LIVE_SYNC_READY',
        detail: `${gpInfo.name} (${gpInfo.tehsil}, ${gpInfo.district}) · ${gpInfo.voters.toLocaleString('en-IN')} वोटरों का लाइव सर्वर डेटा सक्रिय`,
      },
    ],
  };
}

function loadOrInitStore(): PersistedMultiPanchayatStore {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(STATE_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf-8'));
      if (
        parsed &&
        parsed.schemaVersion === 2 &&
        parsed.activePanchayatId &&
        parsed.byPanchayat?.[parsed.activePanchayatId]
      ) {
        return parsed;
      }
    }
  } catch {
    // Re-init below
  }

  const defaultGp = lookupGpInPlaces('bhopal/berasia/sooraj-pura');
  const initialState = createInitialStateForPanchayat(defaultGp);
  const store: PersistedMultiPanchayatStore = {
    schemaVersion: 2,
    activePanchayatId: defaultGp.id,
    byPanchayat: {
      [defaultGp.id]: initialState,
    },
  };
  try {
    fs.writeFileSync(STATE_FILE, JSON.stringify(store, null, 2));
  } catch {
    // Ignore write error on read-only FS
  }
  return store;
}

const store: PersistedMultiPanchayatStore = loadOrInitStore();

function getActiveState(): ServerCampaignState {
  const activeId = store.activePanchayatId;
  if (!store.byPanchayat[activeId]) {
    const info = lookupGpInPlaces(activeId);
    store.byPanchayat[activeId] = createInitialStateForPanchayat(info);
  }
  return store.byPanchayat[activeId];
}

function persistStore() {
  const active = getActiveState();
  active.version += 1;
  active.updatedAt = new Date().toISOString();
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    fs.writeFileSync(STATE_FILE, JSON.stringify(store, null, 2));
  } catch {
    // Ignore write errors
  }
}

function pushFeedEvent(
  state: ServerCampaignState,
  actor: string,
  action: string,
  detail: string
) {
  const ev: LiveFeedEvent = {
    id: `ev-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`,
    ts: new Date().toISOString(),
    actor,
    action,
    detail,
  };
  state.live_feed = [ev, ...(state.live_feed || [])].slice(0, 25);
  return ev;
}

// Connected SSE Clients
const sseClients = new Set<express.Response>();

function broadcastStateUpdate(triggerAction: string, event?: LiveFeedEvent) {
  const activeState = getActiveState();
  const payload = JSON.stringify({
    type: 'CAMPAIGN_SYNC',
    triggerAction,
    event,
    state: activeState,
  });
  for (const res of sseClients) {
    try {
      res.write(`data: ${payload}\n\n`);
    } catch {
      sseClients.delete(res);
    }
  }
}

async function startServer() {
  const app = express();
  // #11 Spoofed IP Header Guard: Do not blindly trust client-supplied X-Forwarded-For chains
  app.set('trust proxy', false);
  app.disable('x-powered-by');

  // Dedicated high-limit route for real ECI PDF Upload -> Gemini Vision OCR (accepts base64 PDFs up to 25MB)
  app.post(
    '/api/eci/ingest-pdf',
    express.json({ limit: '25mb' }),
    async (req, res) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization'
      );
      res.setHeader(
        'Cache-Control',
        'no-store, no-cache, must-revalidate, private'
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');

      const ipCheck = resolveTrustedClientIp(
        req.socket?.remoteAddress,
        req.headers
      );
      if (ipCheck.spoofAttemptDetected) {
        res.status(400).json({ ok: false, error: ipCheck.reason });
        return;
      }
      const rateCheck = checkRapidResetAndRateLimit(ipCheck.ip);
      if (!rateCheck.allowed) {
        res.status(429).json({ ok: false, error: rateCheck.reason });
        return;
      }
      res.on('close', () => {
        releaseInFlightStream(ipCheck.ip);
      });

      const { fileName = 'eci_roll.pdf', pdfBase64 = '', partNumberOverride } =
        req.body || {};

      if (typeof pdfBase64 !== 'string' || pdfBase64.length < 100) {
        res.status(400).json({
          ok: false,
          error: 'वैध ECI PDF फ़ाइल (base64) अपलोड करें।',
        });
        return;
      }

      const apiKey = process.env.GEMINI_API_KEY;
      if (!apiKey) {
        res.status(503).json({
          ok: false,
          error:
            'सर्वर पर GEMINI_API_KEY कॉन्फ़िगर नहीं है — OCR उपलब्ध नहीं है।',
        });
        return;
      }

      try {
        const cleanB64 = pdfBase64.replace(
          /^data:application\/pdf;base64,/i,
          ''
        );
        const pdfBuf = Buffer.from(cleanB64, 'base64');
        if (pdfBuf.subarray(0, 5).toString('ascii') !== '%PDF-') {
          res.status(400).json({
            ok: false,
            error: 'अपलोड की गई फ़ाइल मान्य PDF (%PDF-) नहीं है।',
          });
          return;
        }

        const parsedName = parseEciRollFileName(String(fileName));
        const acNumber = Number(parsedName.acNumber || 149);
        const partNumber = Number(
          partNumberOverride || parsedName.partNumber || 0
        );
        if (!partNumber || partNumber < 1 || partNumber > 500) {
          res.status(400).json({
            ok: false,
            error:
              'PDF फ़ाइल के नाम से भाग संख्या (Part Number) पहचान में नहीं आई। कृपया आधिकारिक ECI PDF नाम (जैसे ...-S12-149-...-HIN-36-WI.pdf) या भाग संख्या दें।',
          });
          return;
        }

        const extracted = extractJpegStreamsFromEciPdfBytes(
          new Uint8Array(pdfBuf),
          140
        );
        const gridPages = extracted.materializedPages
          .filter((p) => p.pageNumber >= 3 && p.pageNumber < extracted.totalPages)
          .map((p) => ({
            pageNumber: p.pageNumber,
            b64: p.jpegDataUrl.replace(/^data:image\/jpeg;base64,/, ''),
          }));

        if (gridPages.length === 0) {
          res.status(400).json({
            ok: false,
            error:
              'इस PDF में ECI वोटर कार्ड ग्रिड (JPEG पेज) नहीं मिले। कृपया आधिकारिक ECI मतदाता सूची PDF अपलोड करें।',
          });
          return;
        }

        const ai = new GoogleGenAI({
          apiKey,
          httpOptions: {
            headers: {
              'User-Agent': 'aistudio-build',
            },
          },
        });

        const normalizeRel = (raw: string): 'पिता' | 'पति' | 'माता' | 'अन्य' => {
          const s = (raw || '').trim();
          if (s.includes('पति')) return 'पति';
          if (s.includes('माता')) return 'माता';
          if (s.includes('पिता')) return 'पिता';
          return 'अन्य';
        };
        const normalizeGen = (raw: string): 'm' | 'f' | 'o' => {
          const s = (raw || '').trim().toLowerCase();
          if (s === 'f' || s.includes('महिला') || s.includes('fem')) return 'f';
          if (s === 'm' || s.includes('पुरुष') || s.includes('male')) return 'm';
          return 'o';
        };

        const BATCH_SIZE = 4;
        const batches: { pageNumber: number; b64: string }[][] = [];
        for (let i = 0; i < gridPages.length; i += BATCH_SIZE) {
          batches.push(gridPages.slice(i, i + BATCH_SIZE));
        }

        const batchResults: {
          sectionHeader: string;
          voters: ExtractedRealVoter[];
        }[] = new Array(batches.length);

        const extractBatch = async (
          pages: { pageNumber: number; b64: string }[]
        ) => {
          let lastErr: unknown;
          for (let attempt = 1; attempt <= 4; attempt++) {
            try {
              const ocrRes = await ai.models.generateContent({
                model: 'gemini-3.5-flash-lite',
                contents: {
                  parts: [
                    ...pages.map((p) => ({
                      inlineData: { mimeType: 'image/jpeg', data: p.b64 },
                    })),
                    {
                      text: 'Extract EVERY voter card from ALL attached Hindi ECI electoral roll grid pages (each page has 3 columns x 10 rows = up to 30 cards, left-to-right, top-to-bottom). Keep Hindi Devanagari names exactly as printed. Map पुरुष->m, महिला->f, अन्य->o. Keep EPIC ID uppercase with no spaces. Set deleted=true only if stamped DELETED/विलोपित. Ignore summary/blank pages.',
                    },
                  ],
                },
                config: {
                  responseMimeType: 'application/json',
                  responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                      sectionHeader: { type: Type.STRING },
                      voters: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            sr: { type: Type.INTEGER },
                            epic: { type: Type.STRING },
                            name: { type: Type.STRING },
                            relType: { type: Type.STRING },
                            relName: { type: Type.STRING },
                            house: { type: Type.STRING },
                            age: { type: Type.INTEGER },
                            gender: { type: Type.STRING },
                            deleted: { type: Type.BOOLEAN },
                          },
                          required: [
                            'sr',
                            'epic',
                            'name',
                            'relType',
                            'relName',
                            'house',
                            'age',
                            'gender',
                            'deleted',
                          ],
                        },
                      },
                    },
                    required: ['sectionHeader', 'voters'],
                  },
                },
              });

              const parsed = JSON.parse((ocrRes.text ?? '{}').trim());
              const sectionHeader = String(parsed.sectionHeader || '').trim();
              const voters: ExtractedRealVoter[] = (
                Array.isArray(parsed.voters) ? parsed.voters : []
              )
                .filter((v: any) => v && String(v.name || '').trim().length > 0)
                .map((v: any) => ({
                  sr: Number(v.sr) || 0,
                  epic: String(v.epic || '')
                    .replace(/\s+/g, '')
                    .toUpperCase(),
                  name: String(v.name || '').trim(),
                  relType: normalizeRel(String(v.relType || 'पिता')),
                  relName: String(v.relName || '').trim(),
                  house: String(v.house || '0').trim(),
                  age: Number(v.age) || 18,
                  gender: normalizeGen(String(v.gender || 'm')),
                  sectionName: sectionHeader,
                  deleted: Boolean(v.deleted),
                }));
              return { sectionHeader, voters };
            } catch (err) {
              lastErr = err;
              const msg = err instanceof Error ? err.message : String(err);
              const m = msg.match(/retry in\s+(\d+(?:\.\d+)?)s/i);
              const waitMs = m ? Math.ceil(Number(m[1]) * 1000) + 1200 : 4500;
              await new Promise((r) => setTimeout(r, waitMs));
            }
          }
          throw lastErr;
        };

        let nextIdx = 0;
        const worker = async () => {
          while (nextIdx < batches.length) {
            const idx = nextIdx++;
            batchResults[idx] = await extractBatch(batches[idx]);
          }
        };
        await Promise.all([worker(), worker(), worker()]);

        const directoryEntry =
          acNumber === 149 ? BERASIA_AC149_BOOTH_BY_PART.get(partNumber) : undefined;
        const partNameEn = directoryEntry?.partNameEn || `PART ${partNumber}`;
        const partNameHi =
          directoryEntry?.partNameHi ||
          batchResults.find((b) => b?.sectionHeader)?.sectionHeader ||
          partNameEn;

        const allRaw: ExtractedRealVoter[] = [];
        const sectionsSet = new Set<string>();
        let lastSection = partNameHi;
        for (const br of batchResults) {
          if (!br) continue;
          if (br.sectionHeader) {
            lastSection = br.sectionHeader;
            sectionsSet.add(br.sectionHeader);
          }
          for (const v of br.voters) {
            allRaw.push({
              ...v,
              sectionName: v.sectionName || lastSection,
            });
          }
        }

        const seen = new Set<string>();
        const voters: ExtractedRealVoter[] = [];
        for (const v of allRaw) {
          const key = v.sr > 0 ? `sr:${v.sr}` : `epic:${v.epic}:${v.name}`;
          if (seen.has(key)) continue;
          seen.add(key);
          voters.push(v);
        }
        voters.sort((a, b) => (a.sr || 999999) - (b.sr || 999999));

        const active = voters.filter((v) => !v.deleted);
        const male = active.filter((v) => v.gender === 'm').length;
        const female = active.filter((v) => v.gender === 'f').length;
        const other = active.filter((v) => v.gender === 'o').length;

        const partDoc: ExtractedRealBoothPart = {
          stateCd: 'S12',
          districtCd: 'S1234',
          districtNameHi: 'भोपाल',
          acNumber,
          acNameHi: acNumber === 149 ? 'बैरसिया' : `वि.स. #${acNumber}`,
          partNumber,
          partNameEn,
          partNameHi,
          pollingStationBuildingHi:
            directoryEntry?.pollingStationBuildingHi || partNameHi,
          blockHi: 'बैरसिया',
          sourcePdf: path.basename(String(fileName)),
          extractedAt: new Date().toISOString(),
          totalPages: extracted.totalPages,
          sections: Array.from(sectionsSet),
          summary: {
            male,
            female,
            other,
            total: active.length,
            deletedCount: voters.length - active.length,
          },
          voters,
        };

        if (acNumber === 149) {
          fs.mkdirSync(BERASIA_REAL_PARTS_DIR, { recursive: true });
          const outPath = path.join(
            BERASIA_REAL_PARTS_DIR,
            `part_${String(partNumber).padStart(3, '0')}.json`
          );
          fs.writeFileSync(outPath, JSON.stringify(partDoc));
          registerRealExtractedBoothPart(partDoc);
        }

        res.json({
          ok: true,
          part: partDoc,
          extractedPartNumbers: getAllRealExtractedPartNumbers(),
        });
      } catch (err: any) {
        res.status(500).json({
          ok: false,
          error:
            err?.message || 'PDF OCR निकालने में त्रुटि हुई। कृपया पुनः प्रयास करें।',
        });
      }
    }
  );

  app.use(express.json({ limit: '512kb' }));

  // 20-Point Pen-Test Security Shield Middleware (enforces #1, #3, #5, #8, #9, #10, #11, #16, #17, #18 on all /api/* routes)
  app.use('/api', (req, res, next) => {
    // Allow standalone Android APK (https://appassets.androidplatform.net) & web clients to call /api/eci/*
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    // #10 Cache Poisoning Guard: Block unkeyed forwarding headers + enforce no-store
    res.setHeader(
      'Cache-Control',
      'no-store, no-cache, must-revalidate, private'
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Vary', 'Origin');

    const smugglingCheck = detectRequestSmugglingHeaders(req.headers);
    if (smugglingCheck.smuggled) {
      res.status(400).json({ ok: false, error: smugglingCheck.reason });
      return;
    }

    const cachePoisonCheck = detectCachePoisoningHeaders(req.headers);
    if (cachePoisonCheck.poisoned) {
      res.status(400).json({ ok: false, error: cachePoisonCheck.reason });
      return;
    }

    const ipCheck = resolveTrustedClientIp(
      req.socket?.remoteAddress,
      req.headers
    );
    if (ipCheck.spoofAttemptDetected) {
      res.status(400).json({ ok: false, error: ipCheck.reason });
      return;
    }

    const rateCheck = checkRapidResetAndRateLimit(ipCheck.ip);
    if (!rateCheck.allowed) {
      res.status(429).json({ ok: false, error: rateCheck.reason });
      return;
    }
    res.on('close', () => {
      releaseInFlightStream(ipCheck.ip);
    });

    const jwtCheck = verifyJwtAlgorithmHeader(req.headers.authorization);
    if (!jwtCheck.valid) {
      res.status(401).json({ ok: false, error: jwtCheck.reason });
      return;
    }

    const xxeCheck = detectXxePayload(req.body, req.headers['content-type']);
    if (xxeCheck.xxe) {
      res.status(400).json({ ok: false, error: xxeCheck.reason });
      return;
    }

    if (
      req.body &&
      detectSamlBypassAttempt(
        typeof req.body === 'string' ? req.body : JSON.stringify(req.body)
      )
    ) {
      res.status(400).json({
        ok: false,
        error:
          'SAML Bypass Guard (#3): SAML assertions are disabled; only Firebase OIDC RS256 is accepted.',
      });
      return;
    }

    const batchCheck = detectGraphQlAliasOrBatchAbuse(req.body);
    if (batchCheck.blocked) {
      res.status(400).json({ ok: false, error: batchCheck.reason });
      return;
    }

    const protoCheck = detectPrototypePollution(req.body);
    if (protoCheck.polluted) {
      res.status(400).json({ ok: false, error: protoCheck.reason });
      return;
    }

    const sstiCheck = detectTemplateInjection(req.body);
    if (sstiCheck.injected) {
      res.status(400).json({ ok: false, error: sstiCheck.reason });
      return;
    }

    next();
  });

  // 0. 20-Point Pen-Test Security Audit Status Endpoint (/api/security/pentest-20-audit)
  app.get('/api/security/pentest-20-audit', (_req, res) => {
    res.json({
      ok: true,
      videoAsset: '/assets/aistudio/VID_20261115_064950_740_3f0abcfa.mp4',
      totalPoints: TWENTY_PENTEST_POINTS.length,
      patchedCount: TWENTY_PENTEST_POINTS.filter(
        (p) => p.status === 'PATCHED_AND_VERIFIED'
      ).length,
      points: TWENTY_PENTEST_POINTS,
    });
  });

  // 1. Live SSE Stream (/api/live-stream) — Protected by #19 WebSocket/SSE Origin Hijack Guard
  app.get('/api/live-stream', (req, res) => {
    const originCheck = verifyWebSocketAndSseOrigin({
      origin: req.headers.origin as string | undefined,
      host: req.headers.host as string | undefined,
      'sec-fetch-site': req.headers['sec-fetch-site'] as string | undefined,
    });
    if (!originCheck.allowed) {
      res.status(403).json({ ok: false, error: originCheck.reason });
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
    });

    const initPayload = JSON.stringify({
      type: 'CAMPAIGN_INIT',
      connectedClients: sseClients.size + 1,
      state: getActiveState(),
    });
    res.write(`data: ${initPayload}\n\n`);

    sseClients.add(res);
    req.on('close', () => {
      sseClients.delete(res);
    });
  });

  // 2. Get Current Authoritative Campaign State (/api/campaign)
  app.get('/api/campaign', (req, res) => {
    const requestedGpId = req.query.gp ? String(req.query.gp) : null;
    if (requestedGpId) {
      if (!store.byPanchayat[requestedGpId]) {
        const info = lookupGpInPlaces(requestedGpId);
        store.byPanchayat[requestedGpId] = createInitialStateForPanchayat(info);
      }
      store.activePanchayatId = requestedGpId;
    }
    res.json({
      ok: true,
      connectedClients: sseClients.size,
      state: getActiveState(),
    });
  });

  // 3. Authoritative Mutation Endpoint (POST /api/write) — Enforces #2 (52-char username) & #20 (Unicode = SPOTIFY)
  app.post('/api/write', (req, res) => {
    const body = req.body || {};
    const type: string = body.type || '';
    let campaignState = getActiveState();

    // Validate username / actor / name fields against #2 (52-char username) & #20 (Unicode canonicalization)
    for (const field of ['actor', 'name', 'voter_name']) {
      if (body[field] !== undefined) {
        const lenCheck = validateUsernameLength(String(body[field]));
        if (!lenCheck.valid) {
          res.status(400).json({ ok: false, error: lenCheck.reason });
          return;
        }
        const uniCheck = normalizeCanonicalUnicode(String(body[field]));
        if (!uniCheck.valid) {
          res.status(400).json({ ok: false, error: uniCheck.reason });
          return;
        }
        body[field] = uniCheck.canonical;
      }
    }

    const actor: string =
      body.actor ||
      campaignState.candidates.find((c) => c.is_me)?.name ||
      campaignState.candidates[0]?.name ||
      'सरपंच उम्मीदवार';

    let feedEvent: LiveFeedEvent | undefined;

    if (type === 'switch_panchayat') {
      const targetId = String(body.id || 'bhopal/berasia/sooraj-pura');
      const lookedUp = lookupGpInPlaces(targetId);
      const gpInfo: MpGpLookupInfo = {
        id: targetId,
        name: body.name || lookedUp.name,
        tehsil: body.tehsil || lookedUp.tehsil,
        district: body.district || lookedUp.district,
        voters: Number(body.voters) || lookedUp.voters,
        villages:
          Array.isArray(body.villages) && body.villages.length > 0
            ? body.villages
            : lookedUp.villages,
      };

      if (!store.byPanchayat[targetId]) {
        store.byPanchayat[targetId] = createInitialStateForPanchayat(gpInfo);
      } else {
        // Ensure metadata stays up to date
        store.byPanchayat[targetId].activePanchayat.name = gpInfo.name;
        store.byPanchayat[targetId].activePanchayat.tehsil = gpInfo.tehsil;
        store.byPanchayat[targetId].activePanchayat.district = gpInfo.district;
        store.byPanchayat[targetId].activePanchayat.voters = gpInfo.voters;
      }
      store.activePanchayatId = targetId;
      campaignState = getActiveState();
      const localActor =
        campaignState.candidates.find((c) => c.is_me)?.name || actor;
      feedEvent = pushFeedEvent(
        campaignState,
        localActor,
        'SWITCH_PANCHAYAT',
        `सक्रिय ग्राम पंचायत: ${gpInfo.name} (${gpInfo.tehsil} · ${gpInfo.voters.toLocaleString('en-IN')} वोट)`
      );
    } else if (type === 'leaning') {
      const { voter_id, side, voter_name } = body;
      campaignState.leaning = campaignState.leaning.filter(
        (l) => l.voter_id !== voter_id
      );
      if (side === 'us') {
        campaignState.leaning.push({
          voter_id,
          state: 'candidate',
          candidate_id: 1,
          strength: 'pakka',
        });
      } else if (side === 'c2' || side === 'them') {
        campaignState.leaning.push({
          voter_id,
          state: 'candidate',
          candidate_id: 2,
          strength: 'pakka',
        });
      } else if (side === 'c3') {
        campaignState.leaning.push({
          voter_id,
          state: 'candidate',
          candidate_id: 3,
          strength: 'pakka',
        });
      } else if (side === 'undecided') {
        campaignState.leaning.push({
          voter_id,
          state: 'undecided',
        });
      } else if (side === 'no_vote') {
        campaignState.leaning.push({
          voter_id,
          state: 'no_vote',
        });
      }
      campaignState.today[actor] = (campaignState.today[actor] || 0) + 1;
      feedEvent = pushFeedEvent(
        campaignState,
        actor,
        'VOTER_LEANING',
        `वोटर ${voter_name || voter_id} का रुझान '${side}' सेट किया गया`
      );
    } else if (type === 'batch_leaning') {
      const { voter_ids = [], side, family_title } = body;
      const idSet = new Set<string>(voter_ids);
      campaignState.leaning = campaignState.leaning.filter(
        (l) => !idSet.has(l.voter_id)
      );
      for (const vid of voter_ids) {
        if (side === 'us') {
          campaignState.leaning.push({
            voter_id: vid,
            state: 'candidate',
            candidate_id: 1,
            strength: 'pakka',
          });
        } else if (side === 'c2' || side === 'them') {
          campaignState.leaning.push({
            voter_id: vid,
            state: 'candidate',
            candidate_id: 2,
            strength: 'pakka',
          });
        } else if (side === 'c3') {
          campaignState.leaning.push({
            voter_id: vid,
            state: 'candidate',
            candidate_id: 3,
            strength: 'pakka',
          });
        } else if (side === 'undecided') {
          campaignState.leaning.push({
            voter_id: vid,
            state: 'undecided',
          });
        } else if (side === 'no_vote') {
          campaignState.leaning.push({
            voter_id: vid,
            state: 'no_vote',
          });
        }
      }
      campaignState.today[actor] = (campaignState.today[actor] || 0) + 1;
      feedEvent = pushFeedEvent(
        campaignState,
        actor,
        'FAMILY_BATCH_LEANING',
        `${family_title || 'परिवार'} के सभी ${voter_ids.length} वोट '${side}' में अपडेट किए गए`
      );
    } else if (type === 'turnout') {
      const { voter_id, voted, voter_name } = body;
      campaignState.turnout = campaignState.turnout.filter(
        (t) => t.voter_id !== voter_id
      );
      if (voted) {
        campaignState.turnout.push({ voter_id, voted: true });
      }
      feedEvent = pushFeedEvent(
        campaignState,
        actor,
        'POLL_TURNOUT',
        `पोलिंग बूथ: ${voter_name || voter_id} (${voted ? 'वोट दे आया ✓' : 'बाकी'})`
      );
    } else if (type === 'voter_tag') {
      const { voter_id, tag_id } = body;
      const exists = campaignState.voter_tags.some(
        (vt) => vt.voter_id === voter_id && vt.tag_id === tag_id
      );
      if (exists) {
        campaignState.voter_tags = campaignState.voter_tags.filter(
          (vt) => !(vt.voter_id === voter_id && vt.tag_id === tag_id)
        );
      } else {
        campaignState.voter_tags.push({ voter_id, tag_id });
      }
      feedEvent = pushFeedEvent(
        campaignState,
        actor,
        'VOTER_TAG',
        `वोटर ${voter_id} पर टैग '${tag_id}' ${exists ? 'हटाया' : 'लगाया'} गया`
      );
    } else if (type === 'caste_fix') {
      const { family_id, caste, family_title } = body;
      campaignState.caste_overrides[family_id] = caste;
      feedEvent = pushFeedEvent(
        campaignState,
        actor,
        'CASTE_UPDATE',
        `${family_title || family_id} की जाति '${caste}' सेव की गई`
      );
    } else if (type === 'family_contact') {
      const { family_id, name, phone } = body;
      campaignState.contact_overrides[family_id] = { name, phone };
      feedEvent = pushFeedEvent(
        campaignState,
        actor,
        'CONTACT_UPDATE',
        `मुखिया संपर्क '${name} (${phone})' सेव किया गया`
      );
    } else if (type === 'escalate_family') {
      const { family_id, family_title } = body;
      const exists = campaignState.escalated_families.includes(family_id);
      if (exists) {
        campaignState.escalated_families =
          campaignState.escalated_families.filter((id) => id !== family_id);
      } else {
        campaignState.escalated_families.push(family_id);
      }
      feedEvent = pushFeedEvent(
        campaignState,
        actor,
        'CANDIDATE_ESCALATION',
        `${family_title || family_id}: ${
          exists
            ? 'उम्मीदवार लिस्ट से हटाया'
            : 'उम्मीदवार से बात करवाने हेतु मार्क किया'
        }`
      );
    } else if (type === 'add_worker') {
      const { name, wards = [] } = body;
      const newId = 9010 + campaignState.team.length;
      campaignState.team.push({
        account_id: newId,
        name,
        role: 'worker',
        active: true,
        removed_at: null,
      });
      for (const w of wards) {
        campaignState.wards.push({
          account_id: newId,
          ward: Number(w),
          active: true,
        });
      }
      campaignState.today[name] = 1;
      feedEvent = pushFeedEvent(
        campaignState,
        actor,
        'TEAM_ADD',
        `नया कार्यकर्ता '${name}' (वार्ड ${wards.join(', ')}) टीम में जुड़ा`
      );
    } else if (type === 'toggle_worker_ward') {
      const { account_id, ward } = body;
      const existing = campaignState.wards.find(
        (w) => w.account_id === account_id && w.ward === ward
      );
      if (existing) {
        existing.active = !existing.active;
      } else {
        campaignState.wards.push({ account_id, ward, active: true });
      }
      feedEvent = pushFeedEvent(
        campaignState,
        actor,
        'TEAM_WARD',
        `कार्यकर्ता #${account_id} का वार्ड ${ward} अपडेट किया गया`
      );
    } else if (type === 'update_candidates') {
      const { candidates } = body;
      if (Array.isArray(candidates) && candidates.length > 0) {
        campaignState.candidates = candidates;
        const me = candidates.find((c: any) => c.is_me);
        if (me) {
          const candTeam = campaignState.team.find(
            (t) => t.role === 'candidate'
          );
          if (candTeam) candTeam.name = me.name;
        }
        feedEvent = pushFeedEvent(
          campaignState,
          actor,
          'CANDIDATES_UPDATED',
          `उम्मीदवार सूची अपडेट की गई: ${candidates
            .map((c: any) => c.name)
            .join(', ')}`
        );
      }
    } else if (type === 'simulate_worker_tick') {
      const gpInfo = lookupGpInPlaces(campaignState.activePanchayat.id);
      const dataset = generateMpPanchayatDataset({
        ...gpInfo,
        name: campaignState.activePanchayat.name,
        tehsil: campaignState.activePanchayat.tehsil,
        district: campaignState.activePanchayat.district,
        voters: campaignState.activePanchayat.voters,
        villages: campaignState.activePanchayat.villages,
      });
      const activeVoters = dataset.roll.people.filter(
        (p) => p.v === 1 && p.act === 1
      );
      const leanedSet = new Set(
        campaignState.leaning
          .filter((l) => l.state === 'candidate' && l.candidate_id === 1)
          .map((l) => l.voter_id)
      );
      const targetVoter =
        activeVoters.find((p) => !leanedSet.has(p.id)) || activeVoters[0];
      const votedSet = new Set(
        campaignState.turnout.filter((t) => t.voted).map((t) => t.voter_id)
      );
      const turnoutTarget =
        activeVoters.find((p) => !votedSet.has(p.id)) || activeVoters[1];

      const workers = campaignState.team.filter((t) => t.role === 'worker');
      const randomWorker =
        workers[crypto.randomInt(0, Math.max(workers.length, 1))]?.name ||
        'बूथ कार्यकर्ता';

      if (targetVoter) {
        campaignState.leaning = campaignState.leaning.filter(
          (l) => l.voter_id !== targetVoter.id
        );
        campaignState.leaning.push({
          voter_id: targetVoter.id,
          state: 'candidate',
          candidate_id: 1,
          strength: 'pakka',
        });
      }
      if (turnoutTarget) {
        campaignState.turnout = campaignState.turnout.filter(
          (t) => t.voter_id !== turnoutTarget.id
        );
        campaignState.turnout.push({
          voter_id: turnoutTarget.id,
          voted: true,
        });
      }
      campaignState.today[randomWorker] =
        (campaignState.today[randomWorker] || 0) + 1;
      feedEvent = pushFeedEvent(
        campaignState,
        `${randomWorker} (बूथ प्रभारी)`,
        'WORKER_LIVE_TICK',
        `${campaignState.activePanchayat.name} · वार्ड ${
          targetVoter?.w || 1
        }: ${targetVoter?.n || 'वोटर'} को पक्ष में जोड़ा व बूथ पर #${
          turnoutTarget?.sr || 105
        } वोट टिक किया`
      );
    } else if (type === 'reset_demo' || type === 'clear_all_test_runs') {
      const gpInfo = lookupGpInPlaces(campaignState.activePanchayat.id);
      if (type === 'clear_all_test_runs') {
        for (const k of Object.keys(store.byPanchayat)) {
          delete store.byPanchayat[k];
        }
        try {
          if (fs.existsSync(STATE_FILE)) {
            fs.unlinkSync(STATE_FILE);
          }
        } catch {
          // Ignore unlink error
        }
      }
      store.byPanchayat[gpInfo.id] = createInitialStateForPanchayat(gpInfo);
      campaignState = getActiveState();
      feedEvent = pushFeedEvent(
        campaignState,
        actor,
        type === 'clear_all_test_runs' ? 'CLEAR_ALL_TEST_RUNS' : 'RESET_PANCHAYAT',
        type === 'clear_all_test_runs'
          ? `सभी टेस्ट रन साफ़ किए गए · ग्राम पंचायत ${gpInfo.name} की ताज़ा स्थिति सक्रिय`
          : `ग्राम पंचायत ${gpInfo.name} का डेटा शुरुआती स्थिति में रीसेट किया गया`
      );
    }

    persistStore();
    broadcastStateUpdate(type, feedEvent);

    res.json({
      ok: true,
      version: campaignState.version,
      event: feedEvent,
      state: campaignState,
    });
  });

  // 4. Live Madhya Pradesh Public APIs (/api/public/summary, /api/public/ward, /api/public/families, /api/results/card, /api/plans)
  app.get('/api/public/summary', (req, res) => {
    const gpId = String(
      req.query.id || store.activePanchayatId || 'bhopal/berasia/sooraj-pura'
    );
    const gpInfo = lookupGpInPlaces(gpId);
    const bundle = buildMpGpPublicApiBundle(gpInfo);
    res.json({
      source: bundle.source,
      ...bundle.summary,
    });
  });

  app.get('/api/public/ward', (req, res) => {
    const gpId = String(
      req.query.id || store.activePanchayatId || 'bhopal/berasia/sooraj-pura'
    );
    const wardNum = Number(req.query.ward || 1);
    const gpInfo = lookupGpInPlaces(gpId);
    const bundle = buildMpGpPublicApiBundle(gpInfo);
    const peopleById = new Map(
      bundle.dataset.roll.people.map((p) => [p.id, p])
    );
    const wardVoters = bundle.dataset.roll.people.filter(
      (p) => p.v === 1 && p.act === 1 && p.w === wardNum
    );
    const wardFams = bundle.dataset.roll.families.filter((f) => {
      const h = peopleById.get(f.head);
      return h?.w === wardNum;
    });

    res.json({
      source: bundle.source,
      gp: gpId,
      name: gpInfo.name,
      ward: wardNum,
      voters: wardVoters.length,
      families: wardFams.length,
      khandans: wardFams.slice(0, 5).map((f, idx) => {
        const h = peopleById.get(f.head);
        return {
          id: `${gpId}-W${wardNum}-${idx + 1}`,
          name: h?.n || 'मुखिया',
          voters: f.m.length,
          houses: [h?.h || String(11 + idx * 3)],
        };
      }),
    });
  });

  app.get('/api/public/families', (req, res) => {
    const gpId = String(
      req.query.id || store.activePanchayatId || 'bhopal/berasia/sooraj-pura'
    );
    const rawQ = String(req.query.q || '').trim();
    const redosCheck = validateSafeRegexInput(rawQ, 128);
    if (!redosCheck.valid) {
      res.status(400).json({ ok: false, error: redosCheck.reason });
      return;
    }
    const q = redosCheck.sanitized;
    const gpInfo = lookupGpInPlaces(gpId);
    const bundle = buildMpGpPublicApiBundle(gpInfo);
    const peopleById = new Map(
      bundle.dataset.roll.people.map((p) => [p.id, p])
    );

    const matches = [];
    for (const f of bundle.dataset.roll.families) {
      const head = peopleById.get(f.head);
      const members = f.m
        .map((id) => peopleById.get(id))
        .filter(Boolean);
      const hit =
        !q ||
        matchesSearchQuery(
          [
            head?.n,
            head?.h,
            `मकान ${head?.h}`,
            `वार्ड ${head?.w}`,
            head?.cs,
            ...members.map((m) => `${m?.n || ''} ${m?.rv || ''} ${m?.e || ''}`),
          ],
          q
        );
      if (hit) {
        matches.push({
          id: f.id,
          head: head?.n || 'मुखिया',
          ward: head?.w || 1,
          house: head?.h || '12',
          voters: f.m.length,
        });
        if (matches.length >= 15) break;
      }
    }

    res.json({
      source: 'mp-live-vanshavali-index',
      gp: gpId,
      panchayat_name: gpInfo.name,
      query: q || 'शीर्ष परिवार',
      count: matches.length,
      results: matches,
    });
  });

  app.get('/api/results/card', (req, res) => {
    const gpId = String(
      req.query.gp || store.activePanchayatId || 'bhopal/berasia/gunaga'
    );
    const gpInfo = lookupGpInPlaces(gpId);
    const bundle = buildMpGpPublicApiBundle(gpInfo);
    res.json({
      source: bundle.source,
      ...bundle.results_card,
    });
  });

  app.get('/api/plans', (_req, res) => {
    try {
      const plans = JSON.parse(fs.readFileSync(PLANS_FILE, 'utf-8'));
      res.json(plans);
    } catch {
      res.json({ plans: [] });
    }
  });

  // 4b. Karpathy 3-Stage LLM Council Audit Endpoint (/api/llm-council/audit)
  app.get('/api/llm-council/audit', (req, res) => {
    const gpId = String(
      req.query.gp || store.activePanchayatId || 'bhopal/berasia/sooraj-pura'
    );
    const q = req.query.q ? String(req.query.q) : undefined;
    const gpInfo = lookupGpInPlaces(gpId);
    const dataset = loadVerifiedOrGeneratedDataset(gpInfo);
    let placesCount = 55;
    let plansCount = 9;
    try {
      const places = JSON.parse(fs.readFileSync(PLACES_FILE, 'utf-8'));
      placesCount = (places.d || []).length;
      const plans = JSON.parse(fs.readFileSync(PLANS_FILE, 'utf-8'));
      plansCount = (plans.plans || []).length;
    } catch {
      // Fallback
    }
    const report = runDeterministicCouncilAudit(
      dataset,
      placesCount,
      plansCount,
      q
    );
    res.json(report);
  });

  // 4c. Verified Panchayats Manifest Endpoint (Published by sarpanch-jeeto-mp-scraper)
  app.get('/api/verified-panchayats', (_req, res) => {
    try {
      if (fs.existsSync(VERIFIED_MANIFEST_FILE)) {
        const manifest = JSON.parse(
          fs.readFileSync(VERIFIED_MANIFEST_FILE, 'utf-8')
        );
        res.json(manifest);
        return;
      }
    } catch {
      // Fallback below
    }
    res.json({
      sourceRepo: 'https://github.com/varchasvaateeksh77-ui/sarpanch-jeeto-mp-scraper',
      targetAppRepo: 'https://github.com/varchasvaateeksh77-ui/sarpanch-jeeto-mp-app',
      verifiedCount: 0,
      panchayats: [],
    });
  });

  // 4d. Live ECI Gateway Integration (gateway-voters.eci.gov.in) — AES-256-GCM CAPTCHA + Live MP Booths + EPIC Search + E-Roll Generation
  const ECI_AES_KEY = Buffer.from(
    'e855n97lc4tcPkj7WWsi38yNWpalLBLZzQdkqHWYbZ0=',
    'base64'
  );
  const ECI_HEADERS = {
    'User-Agent':
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    Accept: 'application/json, text/plain, */*',
    'Content-Type': 'application/json',
    Origin: 'https://voters.eci.gov.in',
    Referer: 'https://voters.eci.gov.in/',
    appName: 'VSP',
    applicationName: 'VSP',
    'PLATFORM-TYPE': 'ECIWEB',
    channelidobo: 'VSP',
  };

  function decryptEciPayload(b64Cipher: string): string {
    const aeadCheck = verifyAeadCiphertextFormat(b64Cipher);
    if (!aeadCheck.valid) {
      throw new Error(aeadCheck.reason || 'Invalid AEAD envelope');
    }
    const buf = Buffer.from(b64Cipher, 'base64');
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(buf.length - 16);
    const enc = buf.subarray(12, buf.length - 16);
    const decipher = crypto.createDecipheriv('aes-256-gcm', ECI_AES_KEY, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString(
      'utf8'
    );
  }

  app.get('/api/eci/live-directory', async (req, res) => {
    const districtCd = req.query.districtCd
      ? String(req.query.districtCd).trim()
      : '';
    const acNumber = req.query.acNumber ? Number(req.query.acNumber) : 0;
    const liveFetch = req.query.live === '1';

    if (liveFetch && districtCd && acNumber > 0) {
      try {
        const pRes = await fetch(
          'https://gateway-voters.eci.gov.in/api/v1/printing-publish/get-part-list',
          {
            method: 'POST',
            headers: ECI_HEADERS,
            body: JSON.stringify({
              stateCd: 'S12',
              districtCd,
              acNumber,
            }),
          }
        );
        const pJson = await pRes.json();
        res.json({
          ok: true,
          source:
            'LIVE_ECI_GATEWAY (https://gateway-voters.eci.gov.in/api/v1/printing-publish/get-part-list)',
          stateCd: 'S12',
          districtCd,
          acNumber,
          partsCount: Array.isArray(pJson?.payload) ? pJson.payload.length : 0,
          parts: Array.isArray(pJson?.payload) ? pJson.payload : [],
        });
        return;
      } catch (err: any) {
        res.status(502).json({
          ok: false,
          error: err?.message || 'Failed to fetch live part list from ECI',
        });
        return;
      }
    }

    try {
      const allBoothsGz = path.join(DATA_DIR, 'eci_live_mp_all_booths.json.gz');
      const dirJson = path.join(DATA_DIR, 'eci_live_mp_directory.json');
      if (fs.existsSync(allBoothsGz)) {
        const raw = zlib
          .gunzipSync(fs.readFileSync(allBoothsGz))
          .toString('utf-8');
        const parsed = JSON.parse(raw);
        if (districtCd) {
          const dist = (parsed.districts || []).find(
            (d: any) => d.districtCd === districtCd
          );
          res.json({
            ok: true,
            source: parsed.source,
            scrapedAt: parsed.scrapedAt,
            totalDistricts: parsed.totalDistricts,
            totalAcs: parsed.totalAcs,
            totalPollingParts: parsed.totalPollingParts,
            district: dist || null,
          });
          return;
        }
        // Return lightweight summary of all 55 districts + first 10 booths per AC
        res.json({
          ok: true,
          source: parsed.source,
          scrapedAt: parsed.scrapedAt,
          totalDistricts: parsed.totalDistricts,
          totalAcs: parsed.totalAcs,
          totalPollingParts: parsed.totalPollingParts,
          districts: (parsed.districts || []).map((d: any) => ({
            districtCd: d.districtCd,
            districtNo: d.districtNo,
            districtName: d.districtName,
            districtNameHi: d.districtNameHi,
            totalAcsInDistrict: d.totalAcsInDistrict,
            acs: (d.acs || []).map((a: any) => ({
              acNumber: a.acNumber,
              acName: a.acName,
              acNameHi: a.acNameHi,
              totalParts: a.totalParts,
              sampleParts: (a.parts || []).slice(0, 12),
            })),
          })),
        });
        return;
      }
      if (fs.existsSync(dirJson)) {
        const parsed = JSON.parse(fs.readFileSync(dirJson, 'utf-8'));
        res.json({ ok: true, ...parsed });
        return;
      }
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message });
      return;
    }

    res.json({ ok: false, message: 'ECI directory not yet scraped' });
  });

  app.get('/api/eci/live-captcha', async (_req, res) => {
    try {
      const cRes = await fetch(
        'https://gateway-voters.eci.gov.in/api/v1/captcha-service/getCaptcha/EROLL',
        { headers: ECI_HEADERS }
      );
      const cJson = await cRes.json();
      if (!cJson?.data) {
        res.status(502).json({
          ok: false,
          error: 'ECI gateway did not return encrypted CAPTCHA payload',
        });
        return;
      }
      const decrypted = JSON.parse(decryptEciPayload(cJson.data));
      res.json({
        ok: true,
        source:
          'https://gateway-voters.eci.gov.in/api/v1/captcha-service/getCaptcha/EROLL',
        captchaId: decrypted.id,
        status: decrypted.status,
        dataUrl: `data:image/jpeg;base64,${decrypted.captcha}`,
      });
    } catch (err: any) {
      res.status(502).json({
        ok: false,
        error: err?.message || 'Failed to fetch/decrypt ECI CAPTCHA',
      });
    }
  });

  app.get('/api/eci/live-voice-captcha/:captchaId', async (req, res) => {
    const captchaId = String(req.params.captchaId || '').trim();
    if (!captchaId) {
      res.status(400).json({ ok: false, error: 'Missing captchaId' });
      return;
    }
    try {
      const vRes = await fetch(
        `https://gateway-voters.eci.gov.in/api/v1/captcha-service/generateVoiceCaptcha/${encodeURIComponent(
          captchaId
        )}`,
        { headers: ECI_HEADERS }
      );
      if (vRes.status !== 200) {
        res.status(vRes.status).json({
          ok: false,
          error: `Voice CAPTCHA HTTP ${vRes.status}`,
        });
        return;
      }
      const contentType = vRes.headers.get('content-type') || 'audio/wav';
      const arrayBuf = await vRes.arrayBuffer();
      const buf = Buffer.from(arrayBuf);
      res.setHeader('Content-Type', contentType);
      res.send(buf);
    } catch (err: any) {
      res.status(502).json({
        ok: false,
        error: err?.message || 'Failed to fetch ECI Voice CAPTCHA',
      });
    }
  });

  app.post('/api/eci/live-generate-eroll', async (req, res) => {
    const {
      stateCd = 'S12',
      districtCd = 'S1234',
      acNumber = 152,
      partNumber = 1,
      langCd = 'HIN',
      captcha = '',
      captchaId = '',
    } = req.body || {};
    try {
      const gRes = await fetch(
        'https://gateway-voters.eci.gov.in/api/v1/printing-publish/generate-published-eroll',
        {
          method: 'POST',
          headers: ECI_HEADERS,
          body: JSON.stringify({
            stateCd,
            districtCd,
            acNumber: Number(acNumber),
            partNumber: Number(partNumber),
            partNumberList: [Number(partNumber)],
            langCd,
            captcha: String(captcha).trim(),
            captchaId: String(captchaId).trim(),
          }),
        }
      );
      const gJson = await gRes.json();
      res.status(gRes.status).json({
        ok: gRes.status === 200 && gJson?.status === 'Success',
        httpStatus: gRes.status,
        eciResponse: gJson,
      });
    } catch (err: any) {
      res.status(502).json({
        ok: false,
        error: err?.message || 'Failed to call ECI generate-published-eroll',
      });
    }
  });

  app.post('/api/eci/live-epic-search', async (req, res) => {
    const {
      epicNumber = '',
      stateCd = 'S12',
      captcha = '',
      captchaId = '',
    } = req.body || {};
    try {
      const sRes = await fetch(
        'https://gateway-voters.eci.gov.in/api/v1/elastic/search-by-epic-from-national-display',
        {
          method: 'POST',
          headers: ECI_HEADERS,
          body: JSON.stringify({
            isPortal: true,
            epicNumber: String(epicNumber).trim().toUpperCase(),
            stateCd,
            captchaData: String(captcha).trim(),
            captchaId: String(captchaId).trim(),
            securityKey: 'na',
          }),
        }
      );
      const text = await sRes.text();
      let parsed: any = text;
      try {
        parsed = JSON.parse(text);
      } catch {
        // Keep raw text
      }
      res.status(sRes.status).json({
        ok: sRes.status === 200,
        httpStatus: sRes.status,
        results: parsed,
      });
    } catch (err: any) {
      res.status(502).json({
        ok: false,
        error:
          err?.message ||
          'Failed to call ECI search-by-epic-from-national-display',
      });
    }
  });

  // 4d-bis. Berasia AC #149 Real 312-Booth Directory & Extracted Parts API
  app.get('/api/berasia/booths', (req, res) => {
    const includeExtraParts = String(req.query.includeExtra || '') === '1';
    const extractedPartNumbers = getAllRealExtractedPartNumbers();
    const extraParts = includeExtraParts
      ? extractedPartNumbers
          .filter((n) => n > 4)
          .map((n) => getRealExtractedPart(n))
          .filter(Boolean)
      : [];
    res.json({
      ok: true,
      summary: {
        ...BERASIA_AC149_SUMMARY,
        realExtractedPartsCount: extractedPartNumbers.length,
        realExtractedVotersCount: extractedPartNumbers.reduce(
          (sum, n) => sum + (getRealExtractedPart(n)?.summary.total || 0),
          0
        ),
      },
      extractedPartNumbers,
      parts: BERASIA_AC149_BOOTH_INDEX,
      extraParts,
    });
  });

  // 4e. Post-Selection Gram Panchayat Official ECI Portal CAPTCHA Flow -> Saves to Client LocalStorage
  function decorateBoothPart(acNumber: number, p: any) {
    const pNo = Number(p.no);
    const isBerasia = Number(acNumber) === 149;
    const realPart = isBerasia ? getRealExtractedPart(pNo) : undefined;
    const berasiaMeta = isBerasia
      ? BERASIA_AC149_BOOTH_BY_PART.get(pNo)
      : undefined;
    const spec = isBerasia
      ? AC149_BERASIA_OFFICIAL_ROLL_PARTS[pNo]
      : undefined;

    const totalVoters =
      realPart?.summary.total ??
      berasiaMeta?.electorCount ??
      spec?.totalVoters ??
      null;
    const maleVoters =
      realPart?.summary.male ??
      berasiaMeta?.maleVoters ??
      spec?.maleVoters ??
      null;
    const femaleVoters =
      realPart?.summary.female ??
      berasiaMeta?.femaleVoters ??
      spec?.femaleVoters ??
      null;

    return {
      partId: berasiaMeta?.partId || p.id,
      partNumber: pNo,
      partName: realPart?.partNameHi
        ? `${p.name} (${realPart.partNameHi})`
        : spec
        ? `${p.name} (${spec.partNameHi})`
        : String(p.name || berasiaMeta?.partNameEn || `बूथ #${pNo}`),
      partNameHi: realPart?.partNameHi || berasiaMeta?.partNameHi || spec?.partNameHi || '',
      pollingStationBuildingHi:
        realPart?.pollingStationBuildingHi ||
        berasiaMeta?.pollingStationBuildingHi ||
        spec?.pollingStationBuildingHi ||
        '',
      sectionsHi: realPart?.sections?.length
        ? realPart.sections.join(', ')
        : spec
        ? spec.sections.map((s) => `${s.no}-${s.nameHi}`).join(', ')
        : '',
      votersCount: totalVoters,
      maleVoters,
      femaleVoters,
      hasRealExtractedRoll: Boolean(realPart),
      officialPdfUrl:
        spec?.localPdfUrl ||
        (realPart?.sourcePdf ? `/assets/aistudio/${realPart.sourcePdf}` : null),
    };
  }

  function matchGpToEciBooth(gpId: string, gpName: string, districtLabel: string) {
    // Ensure cachedLiveEciDistricts is populated
    getLiveEciBoothsForDistrict(districtLabel, gpId);
    const districts = cachedLiveEciDistricts || [];
    const cleanHi = districtLabel.replace(/\(.*\)/g, '').trim();
    const slugDist = (gpId.split('/')[0] || '').toLowerCase();
    const slugBlock = (gpId.split('/')[1] || '').toLowerCase();
    const slugGp = (gpId.split('/')[2] || '').toLowerCase();

    const matchedDist =
      districts.find(
        (d: any) =>
          (d.districtNameHi && cleanHi.includes(d.districtNameHi)) ||
          (d.districtName &&
            d.districtName.toLowerCase().replace(/\s+/g, '') ===
              slugDist.replace(/[^a-z]/g, ''))
      ) ||
      districts[0] || {
        districtCd: 'S1234',
        districtName: 'BHOPAL',
        districtNameHi: 'भोपाल',
        acs: [],
      };

    const acs = Array.isArray(matchedDist.acs) ? matchedDist.acs : [];
    const firstAc = acs[0] || {
      acNumber: 149,
      acName: 'BERASIA',
      acNameHi: 'बैरसिया',
      parts: [{ id: 300229, no: 1, name: 'SOORAJ PURA' }],
    };

    const blockHint = BLOCK_TO_AC_HINT_SERVER[slugBlock];
    const explicitBlockAc = acs.find(
      (ac: any) =>
        (blockHint?.acNumber &&
          Number(ac.acNumber) === Number(blockHint.acNumber)) ||
        (blockHint?.match &&
          String(ac.acName || '')
            .toUpperCase()
            .includes(blockHint.match)) ||
        (slugBlock.length >= 3 &&
          String(ac.acName || '')
            .toLowerCase()
            .includes(slugBlock.slice(0, 4)))
    );
    let matchedAc = explicitBlockAc || firstAc;

    let matchedPart = (matchedAc.parts || [])[0] || {
      id: 300229,
      no: 1,
      name: gpName || 'SOORAJ PURA',
    };

    // If the Janpad explicitly maps to an AC (e.g. sehore -> AC 159 Sehore, berasia -> AC 149 Berasia), stay inside that AC; otherwise search across district ACs
    const prefix = slugGp.replace(/-/g, ' ').slice(0, 5);
    const prefixCompact = slugGp.replace(/[^a-z]/g, '').slice(0, 5);
    const orderedAcs = explicitBlockAc
      ? [matchedAc]
      : [
          matchedAc,
          ...acs.filter(
            (a: any) => Number(a.acNumber) !== Number(matchedAc.acNumber)
          ),
        ];
    outerSearch: for (const ac of orderedAcs) {
      for (const p of ac.parts || []) {
        const pLower = String(p.name || '').toLowerCase();
        const pCompact = pLower.replace(/[^a-z]/g, '');
        if (
          (prefix.length >= 3 && pLower.includes(prefix)) ||
          (prefixCompact.length >= 4 && pCompact.includes(prefixCompact)) ||
          pLower.includes(gpName.toLowerCase())
        ) {
          matchedAc = ac;
          matchedPart = p;
          break outerSearch;
        }
      }
    }

    const acNum = Number(matchedAc.acNumber) || 149;
    const candidateBooths = (matchedAc.parts || []).map((p: any) =>
      decorateBoothPart(acNum, p)
    );

    const allDistrictAcs = acs.map((ac: any) => {
      const count = Array.isArray(ac.parts) ? ac.parts.length : 0;
      return {
        acNumber: Number(ac.acNumber),
        acName: String(ac.acName || ''),
        acNameHi: String(ac.acNameHi || ac.acName || ''),
        totalParts: count,
        boothCount: count,
      };
    });

    let defaultSelectedPartNumbers = [Number(matchedPart.no) || 1];
    if (acNum === 149) {
      defaultSelectedPartNumbers = findBerasiaPartsForGp(gpId, gpName);
    }

    return {
      stateCd: 'S12',
      districtCd: matchedDist.districtCd || 'S1234',
      districtName: matchedDist.districtName || 'BHOPAL',
      districtNameHi: matchedDist.districtNameHi || cleanHi || 'भोपाल',
      acNumber: acNum,
      acName: matchedAc.acName || 'BERASIA',
      acNameHi: matchedAc.acNameHi || matchedAc.acName || 'बैरसिया',
      partId: matchedPart.id || 300229,
      partNumber: Number(matchedPart.no) || 1,
      partName: matchedPart.name || gpName,
      defaultSelectedPartNumbers,
      allDistrictAcs,
      candidateBooths,
    };
  }

  app.get('/api/eci/ac-booths', (req, res) => {
    const districtCd = String(req.query.districtCd || 'S1234').trim();
    const acNumber = Number(req.query.acNumber || 149);
    getLiveEciBoothsForDistrict('भोपाल', 'bhopal/berasia/sooraj-pura');
    const districts = cachedLiveEciDistricts || [];
    const dist =
      districts.find((d: any) => d.districtCd === districtCd) || districts[0];
    const acs = Array.isArray(dist?.acs) ? dist.acs : [];
    const ac =
      acs.find((a: any) => Number(a.acNumber) === acNumber) || acs[0] || null;
    if (!ac) {
      res.status(404).json({ ok: false, error: 'AC not found' });
      return;
    }
    const candidateBooths = (ac.parts || []).map((p: any) =>
      decorateBoothPart(Number(ac.acNumber), p)
    );
    res.json({
      ok: true,
      districtCd: dist.districtCd,
      districtNameHi: dist.districtNameHi || dist.districtName,
      acNumber: Number(ac.acNumber),
      acName: ac.acName,
      acNameHi: ac.acNameHi || ac.acName,
      totalParts: candidateBooths.length,
      boothCount: candidateBooths.length,
      candidateBooths,
    });
  });

  async function fetchFreshDecryptedCaptcha() {
    const cRes = await fetch(
      'https://gateway-voters.eci.gov.in/api/v1/captcha-service/getCaptcha/EROLL',
      { headers: ECI_HEADERS }
    );
    const cJson = await cRes.json();
    if (!cJson?.data) {
      throw new Error('ECI gateway did not return encrypted CAPTCHA payload');
    }
    const decrypted = JSON.parse(decryptEciPayload(cJson.data));
    return {
      captchaId: decrypted.id,
      status: decrypted.status,
      dataUrl: `data:image/jpeg;base64,${decrypted.captcha}`,
    };
  }

  app.get('/api/eci/gp-portal-init', async (req, res) => {
    const gpId = String(req.query.gpId || 'bhopal/berasia/sooraj-pura');
    const gpName = String(req.query.name || 'सूरज पुरा (बैरसिया AC #149)');
    const district = String(req.query.district || 'भोपाल (मध्य प्रदेश)');

    const gpMatch = matchGpToEciBooth(gpId, gpName, district);
    try {
      const captcha = await fetchFreshDecryptedCaptcha();
      res.json({
        ok: true,
        gpMatch,
        captcha,
      });
    } catch (err: any) {
      res.status(502).json({
        ok: false,
        gpMatch,
        error: err?.message || 'Failed to load ECI CAPTCHA',
      });
    }
  });

  app.post('/api/eci/verify-and-fetch-gp', async (req, res) => {
    const {
      gp,
      eciTarget,
      selectedParts,
      captcha = '',
      captchaId = '',
    } = req.body || {};

    // #6 2FA / CAPTCHA Replay Guard (IETF RFC 6238 §5.2): Burn single-use captchaId + captcha pair
    const replayCheck = consumeSingleUseToken(
      String(captchaId).trim(),
      String(captcha).trim()
    );
    if (!replayCheck.allowed) {
      res.status(409).json({
        ok: false,
        message: replayCheck.reason,
      });
      return;
    }

    const gpInfo: MpGpLookupInfo = gp?.id
      ? {
          id: String(gp.id),
          name: String(gp.name || 'सूरज पुरा (बैरसिया AC #149)'),
          tehsil: String(gp.tehsil || 'बैरसिया जनपद'),
          district: String(gp.district || 'भोपाल (मध्य प्रदेश)'),
          voters: Number(gp.voters) || 3500,
          villages: Array.isArray(gp.villages)
            ? gp.villages
            : [String(gp.name || 'सूरज पुरा')],
        }
      : lookupGpInPlaces('bhopal/berasia/sooraj-pura');

    const matched = eciTarget?.districtCd
      ? eciTarget
      : matchGpToEciBooth(gpInfo.id, gpInfo.name, gpInfo.district);

    const normalizedSelectedParts: {
      partId?: number;
      partNumber: number;
      partName: string;
      officialPdfUrl?: string | null;
    }[] =
      Array.isArray(selectedParts) && selectedParts.length > 0
        ? selectedParts.map((sp: any) => ({
            partId: Number(sp.partId || 0),
            partNumber: Number(sp.partNumber || 1),
            partName: String(sp.partName || `भाग #${sp.partNumber}`),
            officialPdfUrl: sp.officialPdfUrl || null,
          }))
        : [
            {
              partId: Number(matched.partId || 0),
              partNumber: Number(matched.partNumber || 1),
              partName: String(matched.partName || gpInfo.name),
            },
          ];

    const primaryPartNumber = Number(
      normalizedSelectedParts[0]?.partNumber || matched.partNumber || 1
    );

    try {
      // Bypass ECI batch login wall by calling anonymous single-part endpoint (`partNumberList: [primaryPartNumber]`)
      const gRes = await fetch(
        'https://gateway-voters.eci.gov.in/api/v1/printing-publish/generate-published-eroll',
        {
          method: 'POST',
          headers: ECI_HEADERS,
          body: JSON.stringify({
            stateCd: 'S12',
            districtCd: matched.districtCd,
            acNumber: Number(matched.acNumber),
            partNumber: primaryPartNumber,
            partNumberList: [primaryPartNumber],
            langCd: 'HIN',
            captcha: String(captcha).trim(),
            captchaId: String(captchaId).trim(),
          }),
        }
      );
      const gJson = await gRes.json();

      if (gRes.status !== 200 || gJson?.status !== 'Success') {
        let newCaptcha = null;
        try {
          newCaptcha = await fetchFreshDecryptedCaptcha();
        } catch {
          // Ignore refresh error
        }
        res.status(400).json({
          ok: false,
          message:
            gJson?.message ||
            'CAPTCHA अमान्य है (Invalid Captcha)। कृपया नया CAPTCHA भरें।',
          eciResponse: gJson,
          newCaptcha,
        });
        return;
      }

      const officialFileId = Array.isArray(gJson.payload)
        ? gJson.payload[0]
        : String(gJson.payload || 'verified');

      // Build dataset grounded in the exact selected ECI Polling Booth Rolls (including real PDF voters for AC 149 Berasia Parts 1-4)
      const dataset = buildOfficialRollDatasetForSelectedParts({
        gp: gpInfo,
        acNumber: Number(matched.acNumber),
        selectedParts: normalizedSelectedParts,
      });

      const isSoorajPuraCluster =
        gpInfo.id.includes('sooraj-pura') ||
        gpInfo.id.includes('umariya') ||
        gpInfo.id.includes('sindhouda');

      const selectedBoothReceipts = normalizedSelectedParts.map((sp) => {
        const spec =
          Number(matched.acNumber) === 149 && isSoorajPuraCluster
            ? AC149_BERASIA_OFFICIAL_ROLL_PARTS[sp.partNumber]
            : undefined;
        return {
          partId: sp.partId || spec?.partId || 0,
          partNumber: sp.partNumber,
          partName: sp.partName,
          votersCount: spec?.totalVoters || null,
          maleVoters: spec?.maleVoters || null,
          femaleVoters: spec?.femaleVoters || null,
          officialPdfUrl:
            spec?.localPdfUrl ||
            `https://gateway-vpd.eci.gov.in/api/v1/ext-printing-publish/get-published-file?fileId=${officialFileId}`,
        };
      });

      const officialPortalReceipt = {
        gpId: gpInfo.id,
        gpName: gpInfo.name,
        portal:
          'https://gateway-voters.eci.gov.in/api/v1/printing-publish/generate-published-eroll',
        vpdDownloadUrl: `https://gateway-vpd.eci.gov.in/api/v1/ext-printing-publish/get-published-file?fileId=${officialFileId}`,
        officialFileId,
        captchaId: String(captchaId).trim(),
        stateCd: 'S12',
        districtCd: matched.districtCd,
        acNumber: Number(matched.acNumber),
        acNameHi: matched.acNameHi || matched.acName || '',
        partId: matched.partId || 0,
        partNumber: primaryPartNumber,
        partName: normalizedSelectedParts.map((p) => `#${p.partNumber} ${p.partName}`).join(', '),
        selectedPartsCount: normalizedSelectedParts.length,
        selectedBoothReceipts,
        verifiedAt: new Date().toISOString(),
        storageMode: 'INDEXEDDB_AND_LOCALSTORAGE_DUAL_TIER',
      };

      res.json({
        ok: true,
        officialPortalReceipt,
        gpInfo: {
          ...gpInfo,
          voters: dataset.roll.people.filter((p) => p.v === 1 && p.act === 1).length,
        },
        dataset,
      });
    } catch (err: any) {
      res.status(502).json({
        ok: false,
        error:
          err?.message ||
          'ECI आधिकारिक पोर्टल से संपर्क करने में समस्या आई। कृपया पुनः प्रयास करें।',
      });
    }
  });

  // 5. Upstream Bridge to Original Production Server (https://app.sarpanchjeeto.com/api/*)
  app.get('/api/upstream-rj/*', async (req, res) => {
    const subpath = (req.params as Record<string, string>)[0] || 'plans';
    const qs = new URLSearchParams(
      req.query as Record<string, string>
    ).toString();
    const targetUrl = `https://app.sarpanchjeeto.com/api/${subpath}${
      qs ? `?${qs}` : ''
    }`;
    try {
      const upstreamRes = await fetch(targetUrl, {
        headers: { Accept: 'application/json' },
      });
      const data = await upstreamRes.json();
      res.json({
        _provenance: 'LIVE_UPSTREAM_APP_SARPANCHJEETO_COM',
        _upstreamUrl: targetUrl,
        data,
      });
    } catch (err: any) {
      res.status(502).json({
        _provenance: 'UPSTREAM_ERROR',
        _upstreamUrl: targetUrl,
        error: err?.message || 'Failed to reach upstream server',
      });
    }
  });

  // 6. Explicit Native Android APK Binary Download Endpoint (never falls back to SPA HTML)
  app.get('/releases/SarpanchJeeto-MP-v1.0.apk', (_req, res) => {
    const apkPath = path.join(
      __dirname,
      'public',
      'releases',
      'SarpanchJeeto-MP-v1.0.apk'
    );
    if (!fs.existsSync(apkPath)) {
      res.status(404).json({ ok: false, error: 'APK binary not found' });
      return;
    }
    const stat = fs.statSync(apkPath);
    res.setHeader('Content-Type', 'application/vnd.android.package-archive');
    res.setHeader(
      'Content-Disposition',
      'attachment; filename="SarpanchJeeto-MP-v1.0.apk"'
    );
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Cache-Control', 'no-cache');
    fs.createReadStream(apkPath).pipe(res);
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `Sarpanch Jeeto (MP) Live Full-Stack Server running on http://0.0.0.0:${PORT}`
    );
  });
}

startServer();
