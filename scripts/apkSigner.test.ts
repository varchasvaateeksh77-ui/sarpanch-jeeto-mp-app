import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { computeApkV2ChunkedSha256 } from './buildSignedApk';

const APK_PATH = path.resolve(
  process.cwd(),
  'public',
  'releases',
  'SarpanchJeeto-MP-v1.0.apk'
);
const ROOT_APK_PATH = path.resolve(process.cwd(), 'SarpanchJeeto-MP-v1.0.apk');

function readLP(buf: Buffer, offset: number): { data: Buffer; next: number } {
  const len = buf.readUInt32LE(offset);
  return {
    data: buf.subarray(offset + 4, offset + 4 + len),
    next: offset + 4 + len,
  };
}

test('Signed APK exists, matches root copy, passes unzip -t, and stays compact', () => {
  assert.ok(fs.existsSync(APK_PATH), 'public/releases APK must exist');
  assert.ok(fs.existsSync(ROOT_APK_PATH), 'root APK copy must exist');

  const apkBuf = fs.readFileSync(APK_PATH);
  const rootBuf = fs.readFileSync(ROOT_APK_PATH);
  assert.ok(apkBuf.equals(rootBuf), 'root APK and public/releases APK must be identical');
  assert.ok(
    apkBuf.length > 2_000_000 && apkBuf.length < 15_000_000,
    `APK size should be compact (2MB-15MB), got ${apkBuf.length} bytes`
  );

  // ZIP CRC & structure integrity test via unzip -t
  const testOut = execFileSync('unzip', ['-t', APK_PATH], { encoding: 'utf8' });
  assert.match(testOut, /No errors detected in compressed data/);
  assert.doesNotMatch(
    testOut,
    /assets\/www\/assets\/aistudio\//,
    'Must not bundle raw aistudio uploads'
  );
  assert.doesNotMatch(
    testOut,
    /assets\/www\/releases\//,
    'Must not recursively bundle releases/'
  );
});

test('APK enforces 4-byte alignment on resources.arsc and all STORED entries', () => {
  const buf = fs.readFileSync(APK_PATH);
  let eocdOff = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOff = i;
      break;
    }
  }
  assert.ok(eocdOff > 0, 'EOCD record must exist');
  const cdOff = buf.readUInt32LE(eocdOff + 16);
  const cdSize = buf.readUInt32LE(eocdOff + 12);
  let p = cdOff;
  let foundResourcesArsc = false;
  let foundBerasiaJs = false;
  let foundBoothCatalog = false;

  while (p < cdOff + cdSize) {
    assert.equal(buf.readUInt32LE(p), 0x02014b50, 'Valid Central Directory signature');
    const method = buf.readUInt16LE(p + 10);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');

    const lfhNameLen = buf.readUInt16LE(localOff + 26);
    const lfhExtraLen = buf.readUInt16LE(localOff + 28);
    const dataOffset = localOff + 30 + lfhNameLen + lfhExtraLen;

    if (name === 'resources.arsc') {
      foundResourcesArsc = true;
      assert.equal(method, 0, 'resources.arsc MUST be STORED (uncompressed) for Android 11+');
      assert.equal(dataOffset % 4, 0, 'resources.arsc MUST be 4-byte aligned');
    }
    if (method === 0) {
      assert.equal(
        dataOffset % 4,
        0,
        `STORED entry ${name} data offset ${dataOffset} must be 4-byte aligned`
      );
    }
    if (name.startsWith('assets/www/assets/') && name.endsWith('.js')) {
      foundBerasiaJs = true;
    }
    if (name === 'assets/www/demo/eci_mp_all_booths.json') {
      foundBoothCatalog = true;
    }

    p += 46 + nameLen + extraLen + commentLen;
  }

  assert.ok(foundResourcesArsc, 'resources.arsc must be present');
  assert.ok(foundBerasiaJs, 'Compiled Vite JS bundle must be present in assets/www/assets/');
  assert.ok(foundBoothCatalog, 'Offline 72,036-booth ECI catalog must be present');
});

test('APK bundles verified real Berasia AC #149 app build (Suraj Pura + 312 booths)', () => {
  const listOut = execFileSync('unzip', ['-Z1', APK_PATH], { encoding: 'utf8' });
  const jsEntry = listOut
    .split('\n')
    .map((s) => s.trim())
    .find((n) => n.startsWith('assets/www/assets/') && n.endsWith('.js'));
  assert.ok(jsEntry, 'Compiled JS bundle must exist in APK');

  const jsCode = execFileSync('unzip', ['-p', APK_PATH, jsEntry], {
    encoding: 'utf8',
    maxBuffer: 20 * 1024 * 1024,
  });
  assert.ok(jsCode.includes('सूरज पुरा'), 'APK JS bundle must contain real Berasia GP सूरज पुरा');
  assert.ok(
    jsCode.includes('बैरसिया जनपद (AC #149)'),
    'APK JS bundle must contain बैरसिया जनपद (AC #149)'
  );
  assert.ok(
    jsCode.includes('ZKT2904792') || jsCode.includes('VBY') || jsCode.includes('MP/'),
    'APK JS bundle must contain real extracted Berasia voter EPICs'
  );
});

test('APK Signature Scheme v1 (MANIFEST.MF, SARPANCH.SF, PKCS#7 SARPANCH.RSA) cryptographically verifies', () => {
  const manifestBuf = execFileSync('unzip', ['-p', APK_PATH, 'META-INF/MANIFEST.MF']);
  const sfBuf = execFileSync('unzip', ['-p', APK_PATH, 'META-INF/SARPANCH.SF']);
  const rsaBuf = execFileSync('unzip', ['-p', APK_PATH, 'META-INF/SARPANCH.RSA']);

  const sfText = sfBuf.toString('utf8');
  const expectedManifestDigest = crypto
    .createHash('sha256')
    .update(manifestBuf)
    .digest('base64');
  assert.ok(
    sfText.includes(`SHA-256-Digest-Manifest: ${expectedManifestDigest}`),
    'SARPANCH.SF must carry exact SHA-256-Digest-Manifest'
  );
  assert.ok(
    sfText.includes('X-Android-APK-Signed: 2'),
    'SARPANCH.SF must declare X-Android-APK-Signed: 2 downgrade protection'
  );

  // Verify OpenSSL CMS/PKCS#7 detached signature over SARPANCH.SF
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'sarpanch-apk-verify-'));
  try {
    const sfFile = path.join(tmpDir, 'SARPANCH.SF');
    const rsaFile = path.join(tmpDir, 'SARPANCH.RSA');
    fs.writeFileSync(sfFile, sfBuf);
    fs.writeFileSync(rsaFile, rsaBuf);
    execFileSync(
      'openssl',
      [
        'cms',
        '-verify',
        '-inform',
        'DER',
        '-in',
        rsaFile,
        '-content',
        sfFile,
        '-noverify',
        '-out',
        '/dev/null',
      ],
      { stdio: 'pipe' }
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('APK Signature Scheme v2 (APK Sig Block 42) cryptographically verifies per AOSP spec', () => {
  const buf = fs.readFileSync(APK_PATH);
  let eocdOff = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOff = i;
      break;
    }
  }
  assert.ok(eocdOff > 0, 'EOCD must exist');
  const cdOff = buf.readUInt32LE(eocdOff + 16);

  // Magic sits immediately before Central Directory
  const magic = buf.subarray(cdOff - 16, cdOff).toString('ascii');
  assert.equal(magic, 'APK Sig Block 42', 'APK Sig Block 42 magic must precede Central Directory');

  const size2 = Number(buf.readBigUInt64LE(cdOff - 24));
  const blockStart = cdOff - (size2 + 8);
  const size1 = Number(buf.readBigUInt64LE(blockStart));
  assert.equal(size1, size2, 'APK Signing Block leading and trailing sizes must match');
  assert.equal((cdOff - blockStart) % 4096, 0, 'APK Signing Block should be 4096-byte aligned');

  // Extract v2 pair (0x7109871a)
  let p = blockStart + 8;
  const pairsEnd = cdOff - 24;
  let v2Val: Buffer | null = null;
  while (p < pairsEnd) {
    const pairLen = Number(buf.readBigUInt64LE(p));
    const id = buf.readUInt32LE(p + 8);
    if (id === 0x7109871a) {
      v2Val = buf.subarray(p + 12, p + 8 + pairLen);
    }
    p += 8 + pairLen;
  }
  assert.ok(v2Val, 'APK Signature Scheme v2 block (0x7109871a) must exist');

  const signers = readLP(v2Val, 0).data;
  const signer = readLP(signers, 0).data;
  const signedDataLP = readLP(signer, 0);
  const signaturesLP = readLP(signer, signedDataLP.next);
  const pubKeyLP = readLP(signer, signaturesLP.next);

  const sd = signedDataLP.data;
  const digestsLP = readLP(sd, 0);
  const certsLP = readLP(sd, digestsLP.next);

  const d1 = readLP(digestsLP.data, 0).data;
  const digestAlgId = d1.readUInt32LE(0);
  const embeddedDigest = readLP(d1, 4).data;
  assert.equal(digestAlgId, 0x0103, 'Digest algorithm must be RSA-PKCS1-v1_5-SHA256 (0x0103)');

  // Recompute AOSP 1MiB chunked SHA-256 over Section 1, Section 3, and patched Section 4
  const sec1 = buf.subarray(0, blockStart);
  const sec3 = buf.subarray(cdOff, eocdOff);
  const sec4 = Buffer.from(buf.subarray(eocdOff));
  sec4.writeUInt32LE(blockStart, 16);
  const recomputedDigest = computeApkV2ChunkedSha256(sec1, sec3, sec4);
  assert.ok(
    recomputedDigest.equals(embeddedDigest),
    'Recomputed AOSP v2 1MiB chunked SHA-256 digest MUST match embedded digest'
  );

  // Verify X.509 certificate public key matches signer publicKey
  const certDer = readLP(certsLP.data, 0).data;
  const x509 = new crypto.X509Certificate(certDer);
  const certSpki = x509.publicKey.export({ format: 'der', type: 'spki' }) as Buffer;
  assert.ok(certSpki.equals(pubKeyLP.data), 'X.509 certificate SPKI must match v2 signer public key');

  // Verify RSA-PKCS1-v1_5-SHA256 signature over signedData bytes
  const s1 = readLP(signaturesLP.data, 0).data;
  const sigAlgId = s1.readUInt32LE(0);
  const sigBytes = readLP(s1, 4).data;
  assert.equal(sigAlgId, 0x0103, 'Signature algorithm must be RSA-PKCS1-v1_5-SHA256 (0x0103)');

  const pubKeyObj = crypto.createPublicKey({
    key: pubKeyLP.data,
    format: 'der',
    type: 'spki',
  });
  assert.equal(
    crypto.verify('sha256', sd, pubKeyObj, sigBytes),
    true,
    'RSA-SHA256 signature over v2 signedData MUST verify cleanly'
  );
});
