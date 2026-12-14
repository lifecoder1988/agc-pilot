import type { AppPackageInspection, PackInfoData, PreflightCheck } from './types.js';

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

export interface ZipEntryMeta {
  name: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

export async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function listZipEntries(bytes: Uint8Array): ZipEntryMeta[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minEocd = Math.max(0, bytes.byteLength - 65557);
  let eocdOffset = -1;
  for (let i = bytes.byteLength - 22; i >= minEocd; i--) {
    if (view.getUint32(i, true) === EOCD_SIG) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Not a valid ZIP/.app archive (missing EOCD signature)');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  const cdEnd = cdOffset + cdSize;
  if (cdOffset > bytes.byteLength || cdEnd > bytes.byteLength) {
    throw new Error('Corrupt ZIP central directory bounds');
  }

  const decoder = new TextDecoder('utf-8');
  const entries: ZipEntryMeta[] = [];
  let pos = cdOffset;
  for (let idx = 0; idx < totalEntries && pos + 46 <= cdEnd; idx++) {
    if (view.getUint32(pos, true) !== CD_SIG) {
      throw new Error(`Invalid ZIP central directory header at offset ${pos}`);
    }
    const compressionMethod = view.getUint16(pos + 10, true);
    const compressedSize = view.getUint32(pos + 20, true);
    const uncompressedSize = view.getUint32(pos + 24, true);
    const nameLen = view.getUint16(pos + 28, true);
    const extraLen = view.getUint16(pos + 30, true);
    const commentLen = view.getUint16(pos + 32, true);
    const localHeaderOffset = view.getUint32(pos + 42, true);

    const nameBytes = bytes.subarray(pos + 46, pos + 46 + nameLen);
    const name = decoder.decode(nameBytes);
    entries.push({
      name,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

async function inflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'undefined') {
    const ds = new DecompressionStream('deflate-raw');
    const copy = new Uint8Array(compressed.byteLength);
    copy.set(compressed);
    const stream = new Blob([copy.buffer]).stream().pipeThrough(ds);
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  }
  throw new Error('DecompressionStream(deflate-raw) is not available in this runtime');
}

export async function readZipEntryBytes(
  bytes: Uint8Array,
  entry: ZipEntryMeta
): Promise<Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const off = entry.localHeaderOffset;
  if (off + 30 > bytes.byteLength || view.getUint32(off, true) !== LFH_SIG) {
    throw new Error(`Invalid local file header for entry "${entry.name}"`);
  }
  const nameLen = view.getUint16(off + 26, true);
  const extraLen = view.getUint16(off + 28, true);
  const dataStart = off + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > bytes.byteLength) {
    throw new Error(`Entry "${entry.name}" exceeds archive bounds`);
  }
  const slice = bytes.subarray(dataStart, dataEnd);
  if (entry.compressionMethod === 0) {
    return new Uint8Array(slice);
  }
  if (entry.compressionMethod === 8) {
    return inflateRaw(slice);
  }
  throw new Error(
    `Unsupported ZIP compression method ${entry.compressionMethod} for "${entry.name}"`
  );
}

export async function inspectHarmonyAppPackage(
  fileName: string,
  bytes: Uint8Array,
  expectedBundleName?: string
): Promise<AppPackageInspection> {
  const sha256 = await computeSha256Hex(bytes);
  const checks: PreflightCheck[] = [];

  if (!fileName.toLowerCase().endsWith('.app')) {
    checks.push({
      id: 'ext',
      severity: 'error',
      messageEn: 'Package file must end with .app (not .hap) for AGC upload.',
      messageZh: 'AGC 分发必须上传 .app 整包，不能直接上传单个 .hap 文件。',
    });
  } else {
    checks.push({
      id: 'ext',
      severity: 'pass',
      messageEn: 'Valid .app package extension.',
      messageZh: '文件后缀为 .app，格式正确。',
    });
  }

  let entriesMeta: ZipEntryMeta[];
  try {
    entriesMeta = listZipEntries(bytes);
  } catch (err) {
    checks.push({
      id: 'zip',
      severity: 'error',
      messageEn: `Archive parse failed: ${(err as Error).message}`,
      messageZh: `压缩包解析失败：${(err as Error).message}`,
    });
    return {
      fileName,
      size: bytes.byteLength,
      sha256,
      entries: [],
      deviceTypes: [],
      expectedHaps: [],
      missingHaps: [],
      checks,
      ok: false,
    };
  }

  const entryNames = entriesMeta.map((e) => e.name);
  const packInfoEntry = entriesMeta.find((e) => e.name === 'pack.info');
  if (!packInfoEntry) {
    checks.push({
      id: 'pack_info',
      severity: 'error',
      messageEn: 'Missing pack.info at archive root — AGC will reject with error 996.',
      messageZh: '包根目录缺少 pack.info，上传 AGC 将触发 996 解析失败。',
    });
    return {
      fileName,
      size: bytes.byteLength,
      sha256,
      entries: entryNames,
      deviceTypes: [],
      expectedHaps: [],
      missingHaps: [],
      checks,
      ok: false,
    };
  }

  let packInfo: PackInfoData;
  try {
    const rawPack = await readZipEntryBytes(bytes, packInfoEntry);
    packInfo = JSON.parse(new TextDecoder('utf-8').decode(rawPack)) as PackInfoData;
  } catch (err) {
    checks.push({
      id: 'pack_info_json',
      severity: 'error',
      messageEn: `pack.info is not valid JSON: ${(err as Error).message}`,
      messageZh: `pack.info JSON 解析失败：${(err as Error).message}`,
    });
    return {
      fileName,
      size: bytes.byteLength,
      sha256,
      entries: entryNames,
      deviceTypes: [],
      expectedHaps: [],
      missingHaps: [],
      checks,
      ok: false,
    };
  }

  const bundleName = packInfo.summary?.app?.bundleName;
  const versionName = packInfo.summary?.app?.version?.name;
  const versionCode = packInfo.summary?.app?.version?.code;
  const modules = packInfo.summary?.modules ?? [];
  const deviceSet = new Set<string>();
  let compatibleApi: number | undefined;
  let targetApi: number | undefined;

  for (const mod of modules) {
    for (const dt of mod.deviceType ?? []) {
      deviceSet.add(dt);
    }
    if (compatibleApi === undefined && mod.apiVersion?.compatible !== undefined) {
      compatibleApi = mod.apiVersion.compatible;
    }
    if (targetApi === undefined && mod.apiVersion?.target !== undefined) {
      targetApi = mod.apiVersion.target;
    }
  }

  const expectedHaps = (packInfo.packages ?? [])
    .map((p) => (p.name ? `${p.name}.hap` : ''))
    .filter(Boolean);
  const entrySet = new Set(entryNames);
  const missingHaps = expectedHaps.filter((h) => !entrySet.has(h));

  if (expectedHaps.length === 0) {
    checks.push({
      id: 'hap_match',
      severity: 'warn',
      messageEn: 'pack.info lists no packages[]; verify package structure.',
      messageZh: 'pack.info 中未声明 packages[]，请确认打包结构。',
    });
  } else if (missingHaps.length > 0) {
    const actualHaps = entryNames.filter((n) => n.endsWith('.hap')).join(', ') || 'none';
    checks.push({
      id: 'hap_match',
      severity: 'error',
      messageEn: `Error 996 Guard: pack.info expects [${expectedHaps.join(', ')}], but archive contains [${actualHaps}]. Rename inner HAP to match pack.info before packing.`,
      messageZh: `防 996 拦截：pack.info 声明的包名为 [${expectedHaps.join(', ')}]，但压缩包内实际为 [${actualHaps}]。上传 AGC 会直接报 996 解析失败，请将内层 HAP 改名一致后重打包。`,
    });
  } else {
    checks.push({
      id: 'hap_match',
      severity: 'pass',
      messageEn: `Inner HAP matches pack.info (${expectedHaps.join(', ')}).`,
      messageZh: `内层 HAP 文件名与 pack.info 完全一致（${expectedHaps.join(', ')}）。`,
    });
  }

  if (expectedBundleName && bundleName && expectedBundleName !== bundleName) {
    checks.push({
      id: 'bundle_match',
      severity: 'error',
      messageEn: `bundleName mismatch: package is "${bundleName}", profile expects "${expectedBundleName}".`,
      messageZh: `包名不匹配：安装包为 "${bundleName}"，当前应用配置为 "${expectedBundleName}"。`,
    });
  } else if (bundleName) {
    checks.push({
      id: 'bundle_match',
      severity: 'pass',
      messageEn: `Bundle ${bundleName} v${versionName ?? '?'} (${versionCode ?? '?'}) verified.`,
      messageZh: `包名 ${bundleName} v${versionName ?? '?'} (${versionCode ?? '?'}) 校验通过。`,
    });
  }

  const ok = checks.every((c) => c.severity !== 'error');
  return {
    fileName,
    size: bytes.byteLength,
    sha256,
    entries: entryNames,
    bundleName,
    versionName,
    versionCode,
    deviceTypes: Array.from(deviceSet),
    compatibleApi,
    targetApi,
    expectedHaps,
    missingHaps,
    checks,
    ok,
  };
}
