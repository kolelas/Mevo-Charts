import { createHash } from 'crypto';
import { inflateRawSync } from 'zlib';

const MAX_COMPRESSED_BYTES = 20 * 1024 * 1024;
const MAX_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 8;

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

export type ArchiveMarket = 'spot' | 'usdm' | 'coinm';
export type ArchiveCadence = 'daily' | 'monthly';

export function buildBinanceVisionArchiveUrl(params: {
  market: ArchiveMarket;
  cadence: ArchiveCadence;
  symbol: string;
  interval: string;
  period: string;
}): string {
  const sym = params.symbol.toUpperCase();
  const marketPath =
    params.market === 'spot'
      ? 'spot'
      : params.market === 'usdm'
        ? 'futures/um'
        : 'futures/cm';
  const filename = `${sym}-${params.interval}-${params.period}.zip`;
  return `https://data.binance.vision/data/${marketPath}/${params.cadence}/klines/${sym}/${params.interval}/${filename}`;
}
