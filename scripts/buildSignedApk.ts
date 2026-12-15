import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';

const APK_SIG_BLOCK_MAGIC = Buffer.from('APK Sig Block 42', 'ascii');
const APK_SIGNATURE_SCHEME_V2_BLOCK_ID = 0x7109871a;
const VERITY_PADDING_BLOCK_ID = 0x42726577;
const SIG_ALG_RSA_PKCS1_V1_5_SHA256 = 0x0103;
const CHUNK_SIZE_BYTES = 1024 * 1024; // 1 MiB AOSP chunk size

const STORED_EXTENSIONS = new Set([
  '.arsc',
  '.json',
  '.html',
  '.js',
  '.css',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
]);

// Standard IEEE 802.3 CRC-32 table
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

export function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipInputEntry {
  name: string;
  data: Buffer;
  storeUncompressed: boolean;
}

interface BuiltZipParts {
  entriesBuf: Buffer;
  centralDirBuf: Buffer;
  eocdBuf: Buffer;
}

function buildZipParts(entries: ZipInputEntry[]): BuiltZipParts {
  const localChunks: Buffer[] = [];
  const cdChunks: Buffer[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const uncompressed = entry.data;
    const method = entry.storeUncompressed ? 0 : 8;
    const payload = entry.storeUncompressed
      ? uncompressed
      : zlib.deflateRawSync(uncompressed, { level: 9 });
    const checksum = crc32(uncompressed);

    // Enforce 4-byte zipalign on uncompressed (STORED) entries (required by Android 11+ for resources.arsc & assets)
    let extraLen = 0;
    if (entry.storeUncompressed) {
      const dataStartWithoutExtra = offset + 30 + nameBuf.length;
      extraLen = (4 - (dataStartWithoutExtra % 4)) % 4;
    }
    const extraBuf = Buffer.alloc(extraLen, 0);

    // Local File Header (30 bytes + name + extra)
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0); // Local file header signature
    lfh.writeUInt16LE(20, 4); // Version needed to extract (2.0)
    lfh.writeUInt16LE(0x0800, 6); // UTF-8 filename flag
    lfh.writeUInt16LE(method, 8); // Compression method
    lfh.writeUInt16LE(0x0000, 10); // Mod time (00:00:00)
    lfh.writeUInt16LE(0x0021, 12); // Mod date (1980-01-01)
    lfh.writeUInt32LE(checksum, 14);
    lfh.writeUInt32LE(payload.length, 18);
    lfh.writeUInt32LE(uncompressed.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    lfh.writeUInt16LE(extraLen, 28);

    const localEntryOffset = offset;
    localChunks.push(lfh, nameBuf, extraBuf, payload);
    offset += lfh.length + nameBuf.length + extraBuf.length + payload.length;

    // Central Directory Header (46 bytes + name)
    const cdh = Buffer.alloc(46);
    cdh.writeUInt32LE(0x02014b50, 0); // Central file header signature
    cdh.writeUInt16LE(20, 4); // Version made by
    cdh.writeUInt16LE(20, 6); // Version needed
    cdh.writeUInt16LE(0x0800, 8); // UTF-8 flag
    cdh.writeUInt16LE(method, 10);
    cdh.writeUInt16LE(0x0000, 12);
    cdh.writeUInt16LE(0x0021, 14);
    cdh.writeUInt32LE(checksum, 16);
    cdh.writeUInt32LE(payload.length, 20);
    cdh.writeUInt32LE(uncompressed.length, 24);
    cdh.writeUInt16LE(nameBuf.length, 28);
    cdh.writeUInt16LE(0, 30); // Extra length in CD
    cdh.writeUInt16LE(0, 32); // File comment length
    cdh.writeUInt16LE(0, 34); // Disk number start
    cdh.writeUInt16LE(0, 36); // Internal attrs
    cdh.writeUInt32LE(0, 38); // External attrs
    cdh.writeUInt32LE(localEntryOffset, 42);

    cdChunks.push(cdh, nameBuf);
  }

  const entriesBuf = Buffer.concat(localChunks);
  const centralDirBuf = Buffer.concat(cdChunks);

  // End of Central Directory (22 bytes)
  const eocdBuf = Buffer.alloc(22);
  eocdBuf.writeUInt32LE(0x06054b50, 0);
  eocdBuf.writeUInt16LE(0, 4);
  eocdBuf.writeUInt16LE(0, 6);
  eocdBuf.writeUInt16LE(entries.length, 8);
  eocdBuf.writeUInt16LE(entries.length, 10);
  eocdBuf.writeUInt32LE(centralDirBuf.length, 12);
  eocdBuf.writeUInt32LE(entriesBuf.length, 16);
  eocdBuf.writeUInt16LE(0, 20);

  return { entriesBuf, centralDirBuf, eocdBuf };
}

function wrapManifestLine(line: string): string {
  const bytes = Buffer.from(line, 'utf8');
  if (bytes.length <= 70) return `${line}\r\n`;
  let out = '';
  let pos = 0;
  let first = true;
  while (pos < line.length) {
    const limit = first ? 70 : 69;
    let slice = '';
    while (
      pos < line.length &&
      Buffer.byteLength(slice + line[pos], 'utf8') <= limit
    ) {
      slice += line[pos];
      pos += 1;
    }
    out += first ? `${slice}\r\n` : ` ${slice}\r\n`;
    first = false;
  }
  return out;
}

function sha256Base64(data: Buffer): string {
  return crypto.createHash('sha256').update(data).digest('base64');
}

function lengthPrefixed(buf: Buffer): Buffer {
  const out = Buffer.alloc(4 + buf.length);
  out.writeUInt32LE(buf.length, 0);
  buf.copy(out, 4);
  return out;
}

export function computeApkV2ChunkedSha256(
  section1: Buffer,
  section3: Buffer,
  section4WithPatchedCdOffset: Buffer
): Buffer {
  const chunkDigests: Buffer[] = [];
  for (const sec of [section1, section3, section4WithPatchedCdOffset]) {
    if (sec.length === 0) {
      const hdr = Buffer.alloc(5);
      hdr[0] = 0xa5;
      hdr.writeUInt32LE(0, 1);
      chunkDigests.push(crypto.createHash('sha256').update(hdr).digest());
      continue;
    }
    for (let off = 0; off < sec.length; off += CHUNK_SIZE_BYTES) {
      const chunk = sec.subarray(off, Math.min(off + CHUNK_SIZE_BYTES, sec.length));
      const hdr = Buffer.alloc(5);
      hdr[0] = 0xa5;
      hdr.writeUInt32LE(chunk.length, 1);
      chunkDigests.push(
        crypto.createHash('sha256').update(hdr).update(chunk).digest()
      );
    }
  }

  const topHdr = Buffer.alloc(5);
  topHdr[0] = 0x5a;
  topHdr.writeUInt32LE(chunkDigests.length, 1);
  const topHash = crypto.createHash('sha256').update(topHdr);
  for (const d of chunkDigests) {
    topHash.update(d);
  }
  return topHash.digest();
}

function buildApkSigningBlockV2(
  section1: Buffer,
  section3: Buffer,
  eocdBeforeBlock: Buffer,
  certDer: Buffer,
  privateKeyPem: string
): Buffer {
  // Compute v2 Merkle top-level SHA-256 digest over Section 1, Section 3, and EOCD (pointing to section1.length)
  const topDigest = computeApkV2ChunkedSha256(section1, section3, eocdBeforeBlock);

  // digest entry: uint32(algId) + lp(digest)
  const digestAlgBuf = Buffer.alloc(4);
  digestAlgBuf.writeUInt32LE(SIG_ALG_RSA_PKCS1_V1_5_SHA256, 0);
  const digestEntry = Buffer.concat([digestAlgBuf, lengthPrefixed(topDigest)]);
  const digestsSeq = lengthPrefixed(lengthPrefixed(digestEntry));

  // certificates sequence: lp(lp(certDer))
  const certsSeq = lengthPrefixed(lengthPrefixed(certDer));

  // additional attributes sequence: empty
  const attrsSeq = lengthPrefixed(Buffer.alloc(0));

  // signedData = digests + certificates + additionalAttributes
  const signedData = Buffer.concat([digestsSeq, certsSeq, attrsSeq]);

  // Sign signedData with RSA PKCS#1 v1.5 + SHA-256
  const privKey = crypto.createPrivateKey(privateKeyPem);
  const signatureBytes = crypto.sign('sha256', signedData, privKey);

  // signatures sequence: lp(lp(uint32(algId) + lp(signatureBytes)))
  const sigAlgBuf = Buffer.alloc(4);
  sigAlgBuf.writeUInt32LE(SIG_ALG_RSA_PKCS1_V1_5_SHA256, 0);
  const sigEntry = Buffer.concat([sigAlgBuf, lengthPrefixed(signatureBytes)]);
  const signaturesSeq = lengthPrefixed(lengthPrefixed(sigEntry));

  // SubjectPublicKeyInfo DER
  const pubKeyDer = crypto
    .createPublicKey(privKey)
    .export({ format: 'der', type: 'spki' }) as Buffer;

  // signer = lp(signedData) + signaturesSeq + lp(pubKeyDer)
  const signer = Buffer.concat([
    lengthPrefixed(signedData),
    signaturesSeq,
    lengthPrefixed(pubKeyDer),
  ]);

  // v2 block value = lp(lp(signer))
  const v2Value = lengthPrefixed(lengthPrefixed(signer));

  // Pair 1: APK Signature Scheme v2
  const v2PairHeader = Buffer.alloc(12);
  v2PairHeader.writeBigUInt64LE(BigInt(4 + v2Value.length), 0);
  v2PairHeader.writeUInt32LE(APK_SIGNATURE_SCHEME_V2_BLOCK_ID, 8);
  const v2Pair = Buffer.concat([v2PairHeader, v2Value]);

  // Optional Pair 2: Verity padding block so total APK Signing Block is a 4096-byte multiple (matches apksigner)
  // Total size = 8 (size1) + pairs.length + 8 (size2) + 16 (magic)
  const baseTotal = 8 + v2Pair.length + 24;
  let pairs = v2Pair;
  const rem = baseTotal % 4096;
  if (rem !== 0) {
    let padNeeded = 4096 - rem;
    if (padNeeded < 12) padNeeded += 4096;
    const padDataLen = padNeeded - 12;
    const padHeader = Buffer.alloc(12);
    padHeader.writeBigUInt64LE(BigInt(4 + padDataLen), 0);
    padHeader.writeUInt32LE(VERITY_PADDING_BLOCK_ID, 8);
    pairs = Buffer.concat([v2Pair, padHeader, Buffer.alloc(padDataLen, 0)]);
  }

  const sizeFieldValue = BigInt(pairs.length + 8 + 16);
  const sizePrefix = Buffer.alloc(8);
  sizePrefix.writeBigUInt64LE(sizeFieldValue, 0);
  const sizeSuffix = Buffer.alloc(8);
  sizeSuffix.writeBigUInt64LE(sizeFieldValue, 0);

  return Buffer.concat([sizePrefix, pairs, sizeSuffix, APK_SIG_BLOCK_MAGIC]);
}

function walkFiles(dir: string, baseDir: string = dir): string[] {
  const results: string[] = [];
  for (const item of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, item.name);
    if (item.isDirectory()) {
      results.push(...walkFiles(full, baseDir));
    } else if (item.isFile()) {
      results.push(path.relative(baseDir, full).replace(/\\/g, '/'));
    }
  }
  return results.sort();
}

function shouldIncludeDistFile(relPath: string): boolean {
  // Never bundle raw uploaded PDFs/screenshots/videos or recursive APK releases
  if (relPath.startsWith('assets/aistudio/')) return false;
  if (relPath.startsWith('releases/')) return false;
  // Exclude statically-inlined JSONs from assets/www/demo/ to keep APK lean,
  // while keeping eci_mp_all_booths.json (which is fetched at runtime for offline 72,036-booth lookup!)
  if (relPath.startsWith('demo/berasia_real_parts/')) return false;
  if (
    relPath === 'demo/berasia_ac149_booths.json' ||
    relPath === 'demo/phulera.json' ||
    relPath === 'demo/places.json' ||
    relPath === 'demo/plans.json' ||
    relPath === 'demo/live_samples.json'
  ) {
    return false;
  }
  return true;
}

export function buildAndSignStandaloneApk(options?: {
  baseApkPath?: string;
  distDir?: string;
  outApkPaths?: string[];
}): {
  outputPaths: string[];
  sizeBytes: number;
  entryCount: number;
  jsBundleName: string;
} {
  const root = process.cwd();
  const baseApkPath =
    options?.baseApkPath ??
    path.join(root, 'public', 'releases', 'SarpanchJeeto-MP-v1.0.apk');
  const distDir = options?.distDir ?? path.join(root, 'dist');
  const outApkPaths = options?.outApkPaths ?? [
    path.join(root, 'public', 'releases', 'SarpanchJeeto-MP-v1.0.apk'),
    path.join(root, 'SarpanchJeeto-MP-v1.0.apk'),
  ];

  if (!fs.existsSync(baseApkPath)) {
    throw new Error(`Base APK not found at ${baseApkPath}`);
  }
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error(
      `Compiled dist/index.html not found at ${distDir}. Run "npm run build" first.`
    );
  }

  // 1. Extract the 4 already-compiled Android native entries from the base APK
  const nativeEntries = [
    { name: 'AndroidManifest.xml', storeUncompressed: false },
    { name: 'res/drawable/ic_launcher.xml', storeUncompressed: false },
    { name: 'resources.arsc', storeUncompressed: true },
    { name: 'classes.dex', storeUncompressed: false },
  ];

  const payloadEntries: ZipInputEntry[] = [];
  for (const ne of nativeEntries) {
    const data = execFileSync('unzip', ['-p', baseApkPath, ne.name], {
      maxBuffer: 20 * 1024 * 1024,
    });
    if (data.length === 0) {
      throw new Error(`Failed to extract ${ne.name} from base APK`);
    }
    payloadEntries.push({
      name: ne.name,
      data,
      storeUncompressed: ne.storeUncompressed,
    });
  }

  // 2. Collect fresh compiled Vite dist/ files into assets/www/*
  const distRelFiles = walkFiles(distDir).filter(shouldIncludeDistFile);
  let jsBundleName = '';
  for (const rel of distRelFiles) {
    const full = path.join(distDir, rel);
    const data = fs.readFileSync(full);
    const ext = path.extname(rel).toLowerCase();
    const zipName = `assets/www/${rel}`;
    if (rel.startsWith('assets/') && rel.endsWith('.js')) {
      jsBundleName = zipName;
    }
    payloadEntries.push({
      name: zipName,
      data,
      storeUncompressed: STORED_EXTENSIONS.has(ext),
    });
  }

  if (!jsBundleName) {
    throw new Error('No compiled JS bundle found under dist/assets/*.js');
  }

  // Keep deterministic alphabetical order for non-META-INF entries
  payloadEntries.sort((a, b) => a.name.localeCompare(b.name));

  // 3. Generate RSA-2048 key + X.509 certificate and create v1 JAR signature files via OpenSSL
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sarpanch-apk-sign-'));
  try {
    const keyPath = path.join(tmpDir, 'release-key.pem');
    const certPemPath = path.join(tmpDir, 'release-cert.pem');
    const certDerPath = path.join(tmpDir, 'release-cert.der');
    const sfPath = path.join(tmpDir, 'SARPANCH.SF');
    const rsaPath = path.join(tmpDir, 'SARPANCH.RSA');

    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        keyPath,
        '-out',
        certPemPath,
        '-days',
        '10000',
        '-sha256',
        '-subj',
        '/CN=Sarpanch Jeeto MP/OU=ElectionTech/O=SarpanchJeeto/L=Bhopal/ST=MP/C=IN',
      ],
      { stdio: 'pipe' }
    );

    execFileSync(
      'openssl',
      ['x509', '-in', certPemPath, '-outform', 'DER', '-out', certDerPath],
      { stdio: 'pipe' }
    );

    const privateKeyPem = fs.readFileSync(keyPath, 'utf8');
    const certDer = fs.readFileSync(certDerPath);

    // Build META-INF/MANIFEST.MF and META-INF/SARPANCH.SF
    const mfHeader = 'Manifest-Version: 1.0\r\nCreated-By: 1.0 (Android)\r\n\r\n';
    const mfSections: Array<{ name: string; raw: Buffer }> = [];
    for (const entry of payloadEntries) {
      const sectionStr =
        wrapManifestLine(`Name: ${entry.name}`) +
        wrapManifestLine(`SHA-256-Digest: ${sha256Base64(entry.data)}`) +
        '\r\n';
      mfSections.push({ name: entry.name, raw: Buffer.from(sectionStr, 'utf8') });
    }
    const manifestBuf = Buffer.concat([
      Buffer.from(mfHeader, 'utf8'),
      ...mfSections.map((s) => s.raw),
    ]);

    const sfHeader =
      'Signature-Version: 1.0\r\n' +
      'Created-By: 1.0 (Android)\r\n' +
      `SHA-256-Digest-Manifest: ${sha256Base64(manifestBuf)}\r\n` +
      'X-Android-APK-Signed: 2\r\n' +
      '\r\n';
    const sfParts: Buffer[] = [Buffer.from(sfHeader, 'utf8')];
    for (const sec of mfSections) {
      const sfSec =
        wrapManifestLine(`Name: ${sec.name}`) +
        wrapManifestLine(`SHA-256-Digest: ${sha256Base64(sec.raw)}`) +
        '\r\n';
      sfParts.push(Buffer.from(sfSec, 'utf8'));
    }
    const sfBuf = Buffer.concat(sfParts);
    fs.writeFileSync(sfPath, sfBuf);

    // Detached CMS/PKCS#7 SignedData DER with SHA-256 + RSA + embedded X.509 cert
    execFileSync(
      'openssl',
      [
        'cms',
        '-sign',
        '-binary',
        '-in',
        sfPath,
        '-signer',
        certPemPath,
        '-inkey',
        keyPath,
        '-outform',
        'DER',
        '-noattr',
        '-md',
        'sha256',
        '-out',
        rsaPath,
      ],
      { stdio: 'pipe' }
    );
    const rsaBuf = fs.readFileSync(rsaPath);

    // 4. Assemble ZIP with payload entries + META-INF v1 signature files
    const allEntries: ZipInputEntry[] = [
      ...payloadEntries,
      { name: 'META-INF/MANIFEST.MF', data: manifestBuf, storeUncompressed: false },
      { name: 'META-INF/SARPANCH.SF', data: sfBuf, storeUncompressed: false },
      { name: 'META-INF/SARPANCH.RSA', data: rsaBuf, storeUncompressed: false },
    ];

    const { entriesBuf, centralDirBuf, eocdBuf } = buildZipParts(allEntries);

    // 5. Build APK Signature Scheme v2 Signing Block & stitch final APK
    const sigBlockV2 = buildApkSigningBlockV2(
      entriesBuf,
      centralDirBuf,
      eocdBuf,
      certDer,
      privateKeyPem
    );

    const finalEocd = Buffer.from(eocdBuf);
    finalEocd.writeUInt32LE(entriesBuf.length + sigBlockV2.length, 16);

    const finalApkBuf = Buffer.concat([
      entriesBuf,
      sigBlockV2,
      centralDirBuf,
      finalEocd,
    ]);

    // 6. Write atomically to all requested output paths
    for (const outPath of outApkPaths) {
      fs.mkdirSync(path.dirname(outPath), { recursive: true });
      const tmpOut = `${outPath}.tmp.${process.pid}`;
      fs.writeFileSync(tmpOut, finalApkBuf);
      fs.renameSync(tmpOut, outPath);
    }

    return {
      outputPaths: outApkPaths,
      sizeBytes: finalApkBuf.length,
      entryCount: allEntries.length,
      jsBundleName,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

// Execute when run directly via tsx scripts/buildSignedApk.ts
if (
  process.argv[1] &&
  path.resolve(process.argv[1]).endsWith(path.join('scripts', 'buildSignedApk.ts'))
) {
  const result = buildAndSignStandaloneApk();
  console.log(
    `[APK Build] Signed v1+v2 APK written (${(result.sizeBytes / (1024 * 1024)).toFixed(2)} MB, ${result.entryCount} entries, bundle=${result.jsBundleName})`
  );
  for (const p of result.outputPaths) {
    console.log(`  -> ${p}`);
  }
}
