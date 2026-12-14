import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, Type } from '@google/genai';
import { extractJpegStreamsFromEciPdfBytes } from '../src/utils/eciPdfExtractor';

export interface ExtractedRealVoter {
  sr: number;
  epic: string;
  name: string;
  relType: 'पिता' | 'पति' | 'माता' | 'अन्य';
  relName: string;
  house: string;
  age: number;
  gender: 'm' | 'f' | 'o';
  sectionName: string;
  deleted: boolean;
}

export interface ExtractedRealBoothPart {
  stateCd: 'S12';
  districtCd: 'S1234';
  districtNameHi: string;
  acNumber: number;
  acNameHi: string;
  partNumber: number;
  partNameEn: string;
  partNameHi: string;
  pollingStationBuildingHi: string;
  blockHi: string;
  sourcePdf: string;
  extractedAt: string;
  totalPages: number;
  sections: string[];
  summary: {
    male: number;
    female: number;
    other: number;
    total: number;
    deletedCount: number;
  };
  voters: ExtractedRealVoter[];
}

const PDF_JOBS = [
  {
    partNumber: 1,
    partNameEn: 'SOORAJ PURA',
    partNameHi: 'सूरज पुरा',
    pollingStationBuildingHi: 'मा.शा. भवन सूरजपुरा',
    pdfPath:
      'public/assets/aistudio/2024-FC-EROLLGEN-S12-149-FinalRoll-Revision2-HIN-1-WI_685f853d.pdf',
  },
  {
    partNumber: 2,
    partNameEn: 'UMARIYA',
    partNameHi: 'उमरिया',
    pollingStationBuildingHi: 'शासकीय प्राथमिक शाला भवन, उमरिया',
    pdfPath:
      'public/assets/aistudio/2024-FC-EROLLGEN-S12-149-FinalRoll-Revision2-HIN-2-WI_bdf199b3.pdf',
  },
  {
    partNumber: 3,
    partNameEn: 'SINDHOUDA (BOOTH 1)',
    partNameHi: 'सिंधौड़ा (बूथ 1)',
    pollingStationBuildingHi: 'शासकीय उच्चतर माध्यमिक विद्यालय, सिंधौड़ा (कक्ष 1)',
    pdfPath:
      'public/assets/aistudio/2024-FC-EROLLGEN-S12-149-FinalRoll-Revision2-HIN-3-WI_fe2aba5c.pdf',
  },
  {
    partNumber: 4,
    partNameEn: 'SINDHOUDA (BOOTH 2)',
    partNameHi: 'सिंधौड़ा (बूथ 2)',
    pollingStationBuildingHi: 'शासकीय उच्चतर माध्यमिक विद्यालय, सिंधौड़ा (कक्ष 2)',
    pdfPath:
      'public/assets/aistudio/2024-FC-EROLLGEN-S12-149-FinalRoll-Revision2-HIN-4-WI_5b685869.pdf',
  },
];

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

function normalizeRelType(raw: string): 'पिता' | 'पति' | 'माता' | 'अन्य' {
  const s = (raw || '').trim();
  if (s.includes('पति')) return 'पति';
  if (s.includes('माता')) return 'माता';
  if (s.includes('पिता')) return 'पिता';
  return 'अन्य';
}

function normalizeGender(raw: string): 'm' | 'f' | 'o' {
  const s = (raw || '').trim().toLowerCase();
  if (s === 'f' || s.includes('महिला') || s.includes('fem')) return 'f';
  if (s === 'm' || s.includes('पुरुष') || s.includes('male')) return 'm';
  return 'o';
}

function parseRetryDelayMs(err: unknown): number {
  const msg = err instanceof Error ? err.message : String(err);
  const m = msg.match(/retry in\s+(\d+(?:\.\d+)?)s/i);
  if (m) return Math.ceil(Number(m[1]) * 1000) + 1500;
  return 6000;
}

async function extractBatchWithRetry(
  pages: { pageNumber: number; b64: string }[],
  maxAttempts = 5
): Promise<{ sectionHeader: string; voters: ExtractedRealVoter[] }> {
  let lastErr: unknown;
  const pageLabel = `${pages[0].pageNumber}-${pages[pages.length - 1].pageNumber}`;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await ai.models.generateContent({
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

      const parsed = JSON.parse((res.text ?? '{}').trim());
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
          relType: normalizeRelType(String(v.relType || 'पिता')),
          relName: String(v.relName || '').trim(),
          house: String(v.house || '0').trim(),
          age: Number(v.age) || 18,
          gender: normalizeGender(String(v.gender || 'm')),
          sectionName: sectionHeader,
          deleted: Boolean(v.deleted),
        }));

      return { sectionHeader, voters };
    } catch (err) {
      lastErr = err;
      const delayMs = parseRetryDelayMs(err);
      console.warn(
        `[Pages ${pageLabel}] attempt ${attempt} failed — waiting ${delayMs}ms`
      );
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  throw lastErr;
}

async function processJob(job: (typeof PDF_JOBS)[number], outDir: string) {
  const outFile = path.join(
    outDir,
    `part_${String(job.partNumber).padStart(3, '0')}.json`
  );
  if (fs.existsSync(outFile)) {
    const existing = JSON.parse(fs.readFileSync(outFile, 'utf-8'));
    if (Array.isArray(existing.voters) && existing.voters.length >= 400) {
      console.log(
        `[SKIP] Part #${job.partNumber} (${job.partNameHi}) already extracted: ${existing.voters.length} voters`
      );
      return existing;
    }
  }

  const bytes = new Uint8Array(fs.readFileSync(job.pdfPath));
  const extracted = extractJpegStreamsFromEciPdfBytes(bytes, 120);
  const gridPages = extracted.materializedPages
    .filter((p) => p.pageNumber >= 3 && p.pageNumber < extracted.totalPages)
    .map((p) => ({
      pageNumber: p.pageNumber,
      b64: p.jpegDataUrl.replace(/^data:image\/jpeg;base64,/, ''),
    }));

  // Group into 4-page batches (120 voters per API call)
  const BATCH_SIZE = 4;
  const batches: { pageNumber: number; b64: string }[][] = [];
  for (let i = 0; i < gridPages.length; i += BATCH_SIZE) {
    batches.push(gridPages.slice(i, i + BATCH_SIZE));
  }

  console.log(
    `[START] Part #${job.partNumber} (${job.partNameHi}) — ${extracted.totalPages} pages -> ${batches.length} batches`
  );

  const CONCURRENCY = 3;
  const batchResults: {
    sectionHeader: string;
    voters: ExtractedRealVoter[];
  }[] = new Array(batches.length);

  let nextIdx = 0;
  async function worker() {
    while (nextIdx < batches.length) {
      const idx = nextIdx++;
      const batch = batches[idx];
      const result = await extractBatchWithRetry(batch);
      batchResults[idx] = result;
      console.log(
        `  Part #${job.partNumber}: batch ${idx + 1}/${batches.length} (pages ${batch[0].pageNumber}-${batch[batch.length - 1].pageNumber}) -> ${result.voters.length} cards`
      );
    }
  }

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  const allVotersRaw: ExtractedRealVoter[] = [];
  const sectionsSet = new Set<string>();
  let lastSection = job.partNameHi;

  for (const br of batchResults) {
    if (!br) continue;
    if (br.sectionHeader) {
      lastSection = br.sectionHeader;
      sectionsSet.add(br.sectionHeader);
    }
    for (const v of br.voters) {
      allVotersRaw.push({
        ...v,
        sectionName: v.sectionName || lastSection,
      });
    }
  }

  // Deduplicate by serial number + EPIC while keeping print order
  const seen = new Set<string>();
  const voters: ExtractedRealVoter[] = [];
  for (const v of allVotersRaw) {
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
    acNumber: 149,
    acNameHi: 'बैरसिया',
    partNumber: job.partNumber,
    partNameEn: job.partNameEn,
    partNameHi: job.partNameHi,
    pollingStationBuildingHi: job.pollingStationBuildingHi,
    blockHi: 'बैरसिया',
    sourcePdf: path.basename(job.pdfPath),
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

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(partDoc));
  console.log(
    `[DONE] Part #${job.partNumber} (${job.partNameHi}): ${active.length} active voters (${male}M / ${female}F, ${voters.length - active.length} deleted) -> ${outFile}`
  );
  return partDoc;
}

async function main() {
  const outDir = 'public/demo/berasia_real_parts';
  const targetArg = process.argv[2] ? Number(process.argv[2]) : null;
  const jobs = targetArg
    ? PDF_JOBS.filter((j) => j.partNumber === targetArg)
    : PDF_JOBS;

  for (const job of jobs) {
    await processJob(job, outDir);
  }
}

main().catch((err) => {
  console.error('Fatal extraction error:', err);
  process.exit(1);
});
