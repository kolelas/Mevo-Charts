import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';

import {
  mergeAndSortBars,
  normalizeBinanceKline,
  normalizeBinanceTimestamp,
  parseBinanceCsvContent,
} from '../src/engine/binanceAdapters';
import { applyLiveBarUpdate, normalizeWsKline } from '../src/engine/binanceWs';
import {
  buildBinanceVisionArchiveUrl,
  computeCrc32,
  extractZipBuffer,
  verifySha256Checksum,
} from '../server/binanceArchive';
import { BinanceRateLimiter, type RateLimitError } from '../server/binanceRateLimiter';

function buildSyntheticZip(entries: Array<{ filename: string; data: Buffer; method?: 0 | 8; corruptCrc?: boolean }>): Buffer {
  const localParts: Buffer[] = [];
  const cdParts: Buffer[] = [];
  let offset = 0;

  for (const e of entries) {
    const method = e.method ?? 8;
    const compressed = method === 8 ? deflateRawSync(e.data) : e.data;
    const rawCrc = computeCrc32(e.data);
    const crc = e.corruptCrc ? (rawCrc ^ 0xffffffff) >>> 0 : rawCrc;
    const nameBuf = Buffer.from(e.filename, 'utf8');

    const localHdr = Buffer.alloc(30);
    localHdr.writeUInt32LE(0x04034b50, 0);
    localHdr.writeUInt16LE(20, 4);
    localHdr.writeUInt16LE(0, 6);
    localHdr.writeUInt16LE(method, 8);
    localHdr.writeUInt16LE(0, 10);
    localHdr.writeUInt16LE(0, 12);
    localHdr.writeUInt32LE(crc, 14);
    localHdr.writeUInt32LE(compressed.length, 18);
    localHdr.writeUInt32LE(e.data.length, 22);
    localHdr.writeUInt16LE(nameBuf.length, 26);
    localHdr.writeUInt16LE(0, 28);

    const localChunk = Buffer.concat([localHdr, nameBuf, compressed]);
    localParts.push(localChunk);

    const cdHdr = Buffer.alloc(46);
    cdHdr.writeUInt32LE(0x02014b50, 0);
    cdHdr.writeUInt16LE(20, 4);
    cdHdr.writeUInt16LE(20, 6);
    cdHdr.writeUInt16LE(0, 8);
    cdHdr.writeUInt16LE(method, 10);
    cdHdr.writeUInt16LE(0, 12);
    cdHdr.writeUInt16LE(0, 14);
    cdHdr.writeUInt32LE(crc, 16);
    cdHdr.writeUInt32LE(compressed.length, 20);
    cdHdr.writeUInt32LE(e.data.length, 24);
    cdHdr.writeUInt16LE(nameBuf.length, 28);
    cdHdr.writeUInt16LE(0, 30);
    cdHdr.writeUInt16LE(0, 32);
    cdHdr.writeUInt16LE(0, 34);
    cdHdr.writeUInt16LE(0, 36);
    cdHdr.writeUInt32LE(0, 38);
    cdHdr.writeUInt32LE(offset, 42);
    cdParts.push(Buffer.concat([cdHdr, nameBuf]));

    offset += localChunk.length;
  }

  const cdOffset = offset;
  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, cdBuf, eocd]);
}

test('Binance timestamp normalization handles 13-digit ms and 16-digit us Spot epochs', () => {
  const ms2024 = normalizeBinanceTimestamp('1735689599000');
  assert.equal(ms2024.unit, 'ms');
  assert.equal(ms2024.ms, 1735689599000);
  assert.equal(ms2024.raw, '1735689599000');

  // Jan 1, 2025+ Spot archive 16-digit microseconds
  const us2025 = normalizeBinanceTimestamp('1735689600000000');
  assert.equal(us2025.unit, 'us');
  assert.equal(us2025.ms, 1735689600000);
  assert.equal(us2025.raw, '1735689600000000');
});

test('12-column Binance CSV parsing supports headered & headerless rows and separates Spot vs COIN-M volumes', () => {
  const spotHeaderedCsv = [
    'open_time,open,high,low,close,volume,close_time,quote_volume,count,taker_buy_volume,taker_buy_quote_volume,ignore',
    '1735689600000000,94000.0,94500.0,93800.0,94200.0,12.5,1735689659999999,1177500.0,410,7.5,706500.0,0',
    '1735689660000000,94200.0,94600.0,94100.0,94400.0,8.0,1735689719999999,755200.0,220,3.0,283200.0,0',
  ].join('\n');

  const spotBars = parseBinanceCsvContent(spotHeaderedCsv, 'spot', 'archive');
  assert.equal(spotBars.length, 2);
  assert.equal(spotBars[0].timestampUnit, 'us');
  assert.equal(spotBars[0].baseAssetVolume, 12.5);
  assert.equal(spotBars[0].quoteAssetVolume, 1177500.0);
  assert.equal(spotBars[0].takerBuyBaseVolume, 7.5);
  assert.equal(spotBars[0].takerBuyQuoteVolume, 706500.0);
  assert.equal(spotBars[0].contractVolume, null);
  assert.equal(spotBars[0].numberOfTrades, 410);
  assert.equal(spotBars[0].buyVol, 7.5);
  assert.equal(spotBars[0].sellVol, 5.0);
  assert.equal(spotBars[0].delta, 2.5);

  const coinmHeaderlessCsv = [
    '1704067200000,42000.0,42500.0,41900.0,42300.0,1500,1704067259999,3.55,180,900,2.13,0',
  ].join('\n');
  const coinmBars = parseBinanceCsvContent(coinmHeaderlessCsv, 'coinm', 'archive');
  assert.equal(coinmBars.length, 1);
  assert.equal(coinmBars[0].timestampUnit, 'ms');
  assert.equal(coinmBars[0].contractVolume, 1500);
  assert.equal(coinmBars[0].baseAssetVolume, 3.55);
  assert.equal(coinmBars[0].quoteAssetVolume, null);
  assert.equal(coinmBars[0].takerBuyContractVolume, 900);
  assert.equal(coinmBars[0].takerBuyBaseVolume, 2.13);
  assert.equal(coinmBars[0].v, 1500);
  assert.equal(coinmBars[0].buyVol, 900);
  assert.equal(coinmBars[0].sellVol, 600);
});

test('PKZIP DEFLATE/STORE extraction, CRC32 mismatch check, SHA-256 checksum & Vision URL builder', () => {
  const csvPayload = Buffer.from(
    '1735689600000000,94000,94100,93900,94050,5.0,1735689659999999,470250,50,2.5,235125,0\n',
    'utf8'
  );
  const deflateZip = buildSyntheticZip([{ filename: 'BTCUSDT-1m-2025-01.csv', data: csvPayload, method: 8 }]);
  const extracted = extractZipBuffer(deflateZip);
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].filename, 'BTCUSDT-1m-2025-01.csv');
  assert.equal(extracted[0].content.toString('utf8'), csvPayload.toString('utf8'));

  const storeZip = buildSyntheticZip([{ filename: 'raw.csv', data: csvPayload, method: 0 }]);
  assert.equal(extractZipBuffer(storeZip)[0].content.toString('utf8'), csvPayload.toString('utf8'));

  const badZip = buildSyntheticZip([{ filename: 'bad.csv', data: csvPayload, method: 8, corruptCrc: true }]);
  assert.throws(() => extractZipBuffer(badZip), /CRC32 checksum mismatch/);

  const sha = createHash('sha256').update(deflateZip).digest('hex');
  assert.equal(verifySha256Checksum(deflateZip, `${sha}  BTCUSDT-1m-2025-01.zip\n`), true);
  assert.equal(verifySha256Checksum(deflateZip, `${'0'.repeat(64)}  BTCUSDT-1m-2025-01.zip`), false);

  assert.equal(
    buildBinanceVisionArchiveUrl({
      market: 'spot',
      cadence: 'monthly',
      symbol: 'btcusdt',
      interval: '1h',
      period: '2025-01',
    }),
    'https://data.binance.vision/data/spot/monthly/klines/BTCUSDT/1h/BTCUSDT-1h-2025-01.zip'
  );
  assert.equal(
    buildBinanceVisionArchiveUrl({
      market: 'usdm',
      cadence: 'daily',
      symbol: 'ETHUSDT',
      interval: '15m',
      period: '2025-01-15',
    }),
    'https://data.binance.vision/data/futures/um/daily/klines/ETHUSDT/15m/ETHUSDT-15m-2025-01-15.zip'
  );
  assert.equal(
    buildBinanceVisionArchiveUrl({
      market: 'coinm',
      cadence: 'monthly',
      symbol: 'BTCUSD_PERP',
      interval: '4h',
      period: '2025-01',
    }),
    'https://data.binance.vision/data/futures/cm/monthly/klines/BTCUSD_PERP/4h/BTCUSD_PERP-4h-2025-01.zip'
  );
});

test('BinanceRateLimiter backs off on HTTP 429 and opens circuit breaker immediately on HTTP 418', async () => {
  const limiter = new BinanceRateLimiter();
  let calls = 0;
  const { response } = await limiter.fetchWithGovernance('spot', 'https://api.binance.com/api/v3/klines', {
    maxRetries: 2,
    fetchImpl: async () => {
      calls++;
      if (calls === 1) {
        return new Response('rate limited', {
          status: 429,
          headers: { 'retry-after': '0' }, // parseRetryAfterMs clamps floor 500ms cleanly
        });
      }
      return new Response(JSON.stringify([['ok']]), {
        status: 200,
        headers: { 'x-mbx-used-weight-1m': '120' },
      });
    },
  });
  assert.equal(calls, 2);
  assert.equal(response.status, 200);
  assert.equal(limiter.getHostState('spot').usedWeight1m, 120);

  let banCalls = 0;
  await assert.rejects(
    () =>
      limiter.fetchWithGovernance('usdm', 'https://fapi.binance.com/fapi/v1/klines', {
        fetchImpl: async () => {
          banCalls++;
          return new Response('banned', { status: 418, headers: { 'retry-after': '60' } });
        },
      }),
    (err: RateLimitError) => err.status === 418 && err.isIpBan === true
  );
  assert.equal(banCalls, 1);

  // Subsequent request must be blocked locally by circuit breaker without hitting fetchImpl
  await assert.rejects(
    () =>
      limiter.fetchWithGovernance('usdm', 'https://fapi.binance.com/fapi/v1/klines', {
        fetchImpl: async () => {
          banCalls++;
          return new Response('should not run', { status: 200 });
        },
      }),
    (err: RateLimitError) => err.status === 418 && err.isIpBan === true
  );
  assert.equal(banCalls, 1);
});

test('WebSocket kline snapshot updates replace forming bars without volume accumulation and merge cleanly', () => {
  const seed = [
    normalizeBinanceKline(
      [1700000000000, '100', '105', '99', '104', '10', 1700000059999, '1040', 25, '6', '624', '0'],
      'spot',
      'rest'
    )!,
  ];

  // Three live updates on the same forming 1m candle (t = 1700000060000)
  const update1 = normalizeWsKline(
    {
      e: 'kline',
      k: { t: 1700000060000, T: 1700000119999, i: '1m', o: '104', h: '106', l: '103', c: '105', v: '4.2', n: 10, x: false, q: '440', V: '2.5', Q: '262' },
    },
    'spot'
  )!;
  const update2 = normalizeWsKline(
    {
      e: 'kline',
      k: { t: 1700000060000, T: 1700000119999, i: '1m', o: '104', h: '107', l: '103', c: '106.5', v: '7.5', n: 18, x: false, q: '790', V: '4.5', Q: '475' },
    },
    'spot'
  )!;
  const finalized = normalizeWsKline(
    {
      e: 'kline',
      k: { t: 1700000060000, T: 1700000119999, i: '1m', o: '104', h: '107.2', l: '103', c: '107', v: '9.0', n: 22, x: true, q: '955', V: '5.5', Q: '585' },
    },
    'spot'
  )!;

  const s1 = applyLiveBarUpdate(seed, update1, '1m', 'spot');
  const s2 = applyLiveBarUpdate(s1.baseBars, update2, '1m', 'spot');
  const s3 = applyLiveBarUpdate(s2.baseBars, finalized, '1m', 'spot');

  assert.equal(s3.displayBars.length, 2);
  // Volume must equal 9.0 (NOT 4.2 + 7.5 + 9.0 = 20.7!)
  assert.equal(s3.displayBars[1].v, 9.0);
  assert.equal(s3.displayBars[1].isClosed, true);
  assert.equal(s3.displayBars[1].c, 107);

  // Merge deduplication when prepending older history keeps ascending sort & exact latest bar
  const older = normalizeBinanceKline(
    [1699999940000, '98', '101', '97', '100', '12', 1699999999999, '1200', 30, '7', '700', '0'],
    'spot',
    'archive'
  )!;
  const merged = mergeAndSortBars(s3.displayBars, [older, s3.displayBars[0]]);
  assert.equal(merged.length, 3);
  assert.equal(merged[0].t, 1699999940000);
  assert.equal(merged[1].t, 1700000000000);
  assert.equal(merged[2].t, 1700000060000);
});
