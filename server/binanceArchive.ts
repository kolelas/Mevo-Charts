import { createHash } from 'crypto';
import { inflateRawSync } from 'zlib';

export const MAX_COMPRESSED_BYTES = 20 * 1024 * 1024;
export const MAX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;
export const MAX_ZIP_ENTRIES = 8;

export class ArchiveSizeLimitError extends Error {
  status = 413;
  constructor(message: string) {
    super(message);
    this.name = 'ArchiveSizeLimitError';
  }
}

/**
 * Reads a fetch Response body incrementally while enforcing a strict byte cap.
 * Immediately cancels the upstream reader and discards partial buffers once exceeded.
 */
export async function readResponseBufferWithLimit(
  response: Response,
  maxBytes: number = MAX_COMPRESSED_BYTES,
  signal?: AbortSignal,
  onLimitExceeded?: () => void
): Promise<Buffer> {
  const contentLenRaw = response.headers.get('content-length');
  if (contentLenRaw) {
    const contentLen = Number(contentLenRaw);
    if (Number.isFinite(contentLen) && contentLen > maxBytes) {
      onLimitExceeded?.();
      try {
        await response.body?.cancel();
      } catch {
        // ignore cancel error
      }
      throw new ArchiveSizeLimitError(`Archive Content-Length ${contentLen} exceeds ${maxBytes} byte cap`);
    }
  }

  if (!response.body) {
    const buf = Buffer.from(await response.arrayBuffer());
    if (buf.length > maxBytes) {
      throw new ArchiveSizeLimitError(`Archive exceeds ${maxBytes} byte cap`);
    }
    return buf;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      if (signal?.aborted) {
        await reader.cancel().catch(() => undefined);
        throw new Error('Archive download aborted');
      }
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;

      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        chunks.length = 0;
        onLimitExceeded?.();
        await reader.cancel().catch(() => undefined);
        throw new ArchiveSizeLimitError(`Archive stream exceeded ${maxBytes} byte cap`);
      }
      chunks.push(value);
    }
  } catch (err) {
    chunks.length = 0;
    throw err;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore lock release errors
    }
  }

  return Buffer.concat(chunks, totalBytes);
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function computeCrc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = CRC32_TABLE[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ExtractedZipEntry {
  filename: string;
  content: Buffer;
}

/**
 * Extracts a PKZIP archive buffer safely using Central Directory metadata,
 * verifying CRC32 checksums and enforcing zip-bomb & entry-count caps.
 */
export function extractZipBuffer(zipBuf: Buffer): ExtractedZipEntry[] {
  if (!Buffer.isBuffer(zipBuf) || zipBuf.length < 22) {
    throw new Error('Archive buffer too small to be a valid ZIP');
  }
  if (zipBuf.length > MAX_COMPRESSED_BYTES) {
    throw new Error(`Archive exceeds ${MAX_COMPRESSED_BYTES} byte cap`);
  }

  // Locate End of Central Directory (signature 0x06054b50)
  const searchStart = Math.max(0, zipBuf.length - 65557);
  let eocdOffset = -1;
  for (let pos = zipBuf.length - 22; pos >= searchStart; pos--) {
    if (zipBuf.readUInt32LE(pos) === 0x06054b50) {
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset === -1) {
    throw new Error('Invalid ZIP archive: EOCD signature missing');
  }

  const totalEntries = zipBuf.readUInt16LE(eocdOffset + 10);
  const cdOffset = zipBuf.readUInt32LE(eocdOffset + 16);
  if (totalEntries === 0 || totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error(`Unexpected ZIP entry count: ${totalEntries}`);
  }
  if (cdOffset >= eocdOffset) {
    throw new Error('Corrupt ZIP Central Directory offset');
  }

  const entries: ExtractedZipEntry[] = [];
  let cursor = cdOffset;
  let totalUncompressed = 0;

  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > eocdOffset || zipBuf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('Corrupt ZIP Central Directory header');
    }

    const method = zipBuf.readUInt16LE(cursor + 10);
    const expectedCrc = zipBuf.readUInt32LE(cursor + 16);
    const compressedSize = zipBuf.readUInt32LE(cursor + 20);
    const uncompressedSize = zipBuf.readUInt32LE(cursor + 24);
    const nameLen = zipBuf.readUInt16LE(cursor + 28);
    const extraLen = zipBuf.readUInt16LE(cursor + 30);
    const commentLen = zipBuf.readUInt16LE(cursor + 32);
    const localHeaderOffset = zipBuf.readUInt32LE(cursor + 42);
    const filename = zipBuf.toString('utf8', cursor + 46, cursor + 46 + nameLen);
    if (!filename || filename.includes('\0') || filename.startsWith('/') || filename.startsWith('\\') || /(^|[\\/])\.\.([\\/]|$)/.test(filename)) {
      throw new Error(`Unsafe ZIP entry filename rejected: "${filename}"`);
    }

    cursor += 46 + nameLen + extraLen + commentLen;

    if (uncompressedSize > MAX_UNCOMPRESSED_BYTES || totalUncompressed + uncompressedSize > MAX_UNCOMPRESSED_BYTES) {
      throw new Error('Archive exceeds uncompressed safety threshold (50MB)');
    }
    if (localHeaderOffset + 30 > zipBuf.length || zipBuf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Corrupt local file header for "${filename}"`);
    }

    const localNameLen = zipBuf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > zipBuf.length) {
      throw new Error(`Truncated compressed payload for "${filename}"`);
    }

    const compressedSlice = zipBuf.subarray(dataStart, dataEnd);
    let content: Buffer;
    if (method === 0) {
      content = Buffer.from(compressedSlice);
    } else if (method === 8) {
      content = inflateRawSync(compressedSlice, { maxOutputLength: MAX_UNCOMPRESSED_BYTES });
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for "${filename}"`);
    }

    if (content.length !== uncompressedSize) {
      throw new Error(`Size mismatch extracting "${filename}": expected ${uncompressedSize}, got ${content.length}`);
    }
    const actualCrc = computeCrc32(content);
    if (actualCrc !== expectedCrc) {
      throw new Error(`CRC32 checksum mismatch extracting "${filename}"`);
    }

    totalUncompressed += content.length;
    entries.push({ filename, content });
  }

  return entries;
}

/**
 * Verifies a ZIP payload against a Binance `.CHECKSUM` text file (`<sha256>  <filename>`).
 */
export function verifySha256Checksum(payload: Buffer, checksumFileText: string): boolean {
  const token = checksumFileText.trim().split(/\s+/)[0]?.toLowerCase();
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return false;
  const actual = createHash('sha256').update(payload).digest('hex').toLowerCase();
  return actual === token;
}

export function computePayloadSha256(payload: Buffer): string {
  return createHash('sha256').update(payload).digest('hex').toLowerCase();
}

export type ArchiveMarket = 'spot' | 'usdm' | 'coinm';
export type ArchiveCadence = 'daily' | 'monthly';
export type ArchiveDatasetType = 'klines' | 'aggTrades';

export function isValidArchivePeriod(cadence: string, period: string): boolean {
  if (cadence === 'daily') {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(period);
    if (!m) return false;
    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    if (year < 2017 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
    const d = new Date(Date.UTC(year, month - 1, day));
    return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
  }
  if (cadence === 'monthly') {
    const m = /^(\d{4})-(\d{2})$/.exec(period);
    if (!m) return false;
    const year = Number(m[1]);
    const month = Number(m[2]);
    return year >= 2017 && year <= 2100 && month >= 1 && month <= 12;
  }
  return false;
}

export function buildBinanceVisionArchiveUrl(params: {
  market: ArchiveMarket;
  cadence: ArchiveCadence;
  symbol: string;
  interval: string;
  period: string;
  datasetType?: ArchiveDatasetType;
}): string {
  const sym = params.symbol.toUpperCase();
  const marketPath =
    params.market === 'spot'
      ? 'spot'
      : params.market === 'usdm'
        ? 'futures/um'
        : 'futures/cm';
  if (params.datasetType === 'aggTrades') {
    const filename = `${sym}-aggTrades-${params.period}.zip`;
    return `https://data.binance.vision/data/${marketPath}/${params.cadence}/aggTrades/${sym}/${filename}`;
  }
  const filename = `${sym}-${params.interval}-${params.period}.zip`;
  return `https://data.binance.vision/data/${marketPath}/${params.cadence}/klines/${sym}/${params.interval}/${filename}`;
}
