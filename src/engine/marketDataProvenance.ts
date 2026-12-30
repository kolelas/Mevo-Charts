/**
 * MEVO CHARTS — Batch 4.5A.3: Trusted Market-Data Series Provenance Registry
 *
 * Module-private WeakMap registry linking exact normalized bar-array identities
 * produced by trusted internal market-data adapters and resampling paths to
 * immutable, SHA-256 content-digested provenance records.
 *
 * Security & Integrity Rules:
 *  - No public user-facing registration function exists for arbitrary attestations.
 *  - Every provenance record is deeply frozen and carries NO raw object references,
 *    memory addresses, secrets, or mutable trust flags.
 *  - Reads (`resolveTrustedSeriesProvenance`) always recompute the exact live
 *    SHA-256 content digest of the supplied array (and of its parent array for
 *    derived/resampled series when retained) and fail closed on any mismatch.
 *  - Caller-supplied objects (e.g. `resamplingOrigin`, `AdapterMeta.volumeUnit`,
 *    `evidenceEligible`, or unattested bar `volumeClass`) never grant trust.
 *  - Zero external imports beyond `types/mevo.ts` and `timeframes.ts` to keep
 *    the dependency graph acyclic across adapters, WebSocket handlers, and AI evidence.
 */

import type {
  Bar,
  ContinuousContractType,
  MarketDataProviderId,
  MarketType,
  SeriesType,
  Timeframe,
} from '../types/mevo.ts';
import { ALL_TIMEFRAMES, TF_MS } from './timeframes.ts';

export const PROVENANCE_RECORD_VERSION = '4.5a.6' as const;

export type DirectSourceLayer = 'archive' | 'rest' | 'ws';

export type ProvenanceSourceTier =
  | 'binance_archive'
  | 'binance_rest'
  | 'binance_ws'
  | 'binance_hybrid'
  | 'multi_asset_broker'
  | 'multi_asset_mevo'
  | 'imported_csv'
  | 'synthetic_demo'
  | 'resampled_derived'
  | 'mixed_unverified'
  | 'unknown';

export type ProvenanceLineageKind = 'direct' | 'derived';
export type ProvenanceVerificationStatus = 'verified' | 'unverified';

export interface TrustedVolumeSemantics {
  readonly unit: 'base_asset' | 'contracts';
  readonly label: string;
  readonly verified: true;
  readonly method: 'binance_spot_spec' | 'binance_usdm_spec' | 'binance_coinm_spec';
}

export interface ResamplingRelationRecord {
  readonly baseTimeframe: Timeframe;
  readonly targetTimeframe: Timeframe;
  readonly parentSeriesDigest: string;
}

export interface TrustedSeriesProvenanceRecord {
  readonly version: typeof PROVENANCE_RECORD_VERSION;
  readonly providerId: MarketDataProviderId;
  readonly providerLabel: string;
  readonly exchange: string;
  readonly symbol: string;
  readonly pair: string | null;
  readonly marketType: MarketType;
  readonly timeframe: Timeframe;
  readonly sourceTimeframe: Timeframe;
  readonly seriesType: SeriesType;
  readonly contractType: ContinuousContractType | null;
  readonly sourceTier: ProvenanceSourceTier;
  readonly lineageKind: ProvenanceLineageKind;
  readonly verificationStatus: ProvenanceVerificationStatus;
  readonly sourceLayers: readonly string[];
  readonly directSourceLayer: DirectSourceLayer | null;
  readonly hasMixedSourceLayers: boolean;
  readonly hasImportedOrSynthetic: boolean;
  readonly providerCapabilityIdentity: string;
  readonly verifiedVolumeSemantics: TrustedVolumeSemantics | null;
  readonly seriesDigest: string;
  readonly parentSeriesDigest: string | null;
  readonly resamplingRelation: ResamplingRelationRecord | null;
  readonly unverifiedReason: string | null;
}

export interface TrustedSeriesProvenanceCheck {
  readonly registered: boolean;
  readonly valid: boolean;
  readonly record: TrustedSeriesProvenanceRecord | null;
  readonly reason: string | null;
}

export type BinanceProvenanceMarket = 'spot' | 'usdm' | 'coinm';

export const BINANCE_PROVIDER_SPECS: Readonly<
  Record<
    BinanceProvenanceMarket,
    Readonly<{
      providerId: MarketDataProviderId;
      providerLabel: string;
      exchange: string;
      capabilityIdentity: string;
      volumeSemantics: TrustedVolumeSemantics;
    }>
  >
> = Object.freeze({
  spot: Object.freeze({
    providerId: 'binance-spot',
    providerLabel: 'Binance Spot Public Market Data',
    exchange: 'BINANCE-SPOT',
    capabilityIdentity: 'binance-spot:public-klines:base-asset-v1',
    volumeSemantics: Object.freeze({
      unit: 'base_asset',
      label: 'Base Asset (Quote vol separate)',
      verified: true,
      method: 'binance_spot_spec',
    }),
  }),
  usdm: Object.freeze({
    providerId: 'binance-usdm',
    providerLabel: 'Binance USDⓈ-M Futures Public Data',
    exchange: 'BINANCE-USDM',
    capabilityIdentity: 'binance-usdm:public-klines:base-asset-v1',
    volumeSemantics: Object.freeze({
      unit: 'base_asset',
      label: 'Base Asset (Quote vol separate)',
      verified: true,
      method: 'binance_usdm_spec',
    }),
  }),
  coinm: Object.freeze({
    providerId: 'binance-coinm',
    providerLabel: 'Binance COIN-M Futures Public Data',
    exchange: 'BINANCE-COINM',
    capabilityIdentity: 'binance-coinm:public-klines:contracts-v1',
    volumeSemantics: Object.freeze({
      unit: 'contracts',
      label: 'Contracts (Base Asset vol separate)',
      verified: true,
      method: 'binance_coinm_spec',
    }),
  }),
});

const VALID_TIMEFRAME_SET = new Set<string>(ALL_TIMEFRAMES);
const VALID_CONTRACT_TYPE_SET = new Set<string>([
  'PERPETUAL',
  'CURRENT_QUARTER',
  'NEXT_QUARTER',
]);
const DIRECT_VERIFIED_LAYERS = new Set<string>(['archive', 'rest', 'ws']);

/**
 * Module-private registries. Never exported, never serialized, never mutated externally.
 */
const SERIES_PROVENANCE_REGISTRY = new WeakMap<readonly Bar[], TrustedSeriesProvenanceRecord>();
const DERIVED_PARENT_ARRAY_REFS = new WeakMap<readonly Bar[], readonly Bar[]>();

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr32(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}

/**
 * Pure synchronous FIPS 180-4 SHA-256 hex digest. Works identically in browser
 * and Node.js runtimes with zero external dependencies. Used strictly for
 * deterministic content identity / change detection (not auth or secrets).
 */
export function sha256Hex(input: string): string {
  const bytes = new TextEncoder().encode(input);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x1_0000_0000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr32(w[i - 15], 7) ^ rotr32(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr32(w[i - 2], 17) ^ rotr32(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr32(e, 6) ^ rotr32(e, 11) ^ rotr32(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr32(a, 2) ^ rotr32(a, 13) ^ rotr32(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((x) => x.toString(16).padStart(8, '0'))
    .join('');
}

/**
 * Recursive stable JSON serialization with lexicographically sorted object keys,
 * preserved array order, `-0` normalized to `0`, and non-finite numbers mapped to `null`.
 */
export function canonicalizeJson(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  const t = typeof value;
  if (t === 'number') {
    if (!Number.isFinite(value)) return 'null';
    return JSON.stringify(Object.is(value, -0) ? 0 : value);
  }
  if (t === 'boolean' || t === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  }
  if (t === 'object') {
    const rec = value as Record<string, unknown>;
    const keys = Object.keys(rec)
      .filter((k) => rec[k] !== undefined)
      .sort();
    const parts = keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson(rec[k])}`);
    return `{${parts.join(',')}}`;
  }
  return 'null';
}

/**
 * Computes a complete synchronous SHA-256 digest across every bar in the series
 * (price, volume, timestamps, flags, provenance, and microstructure fields).
 */
export function computeBarsSeriesDigest(bars: readonly Bar[]): string {
  const serialized = bars.map((b) => [
    b.t,
    b.openTime ?? null,
    b.closeTime ?? null,
    b.rawOpenTime ?? null,
    b.timestampUnit ?? null,
    b.o,
    b.h,
    b.l,
    b.c,
    b.v,
    b.buyVol,
    b.sellVol,
    b.delta,
    b.isClosed ?? null,
    b.isResampled ?? null,
    b.isIncomplete ?? null,
    b.hasMissingBaseBars ?? null,
    b.missingBaseBarCount ?? null,
    b.volumeClass ?? null,
    b.hasVerifiedTakerDelta ?? null,
    b.deltaProvenance ?? null,
    b.volumeValidationError ?? null,
    b.marketType ?? null,
    b.seriesType ?? null,
    b.contractType ?? null,
    b.sourceLayer ?? null,
    b.baseAssetVolume ?? null,
    b.quoteAssetVolume ?? null,
    b.contractVolume ?? null,
    b.takerBuyBaseVolume ?? null,
    b.takerBuyQuoteVolume ?? null,
    b.takerBuyContractVolume ?? null,
    b.numberOfTrades ?? null,
  ]);
  return sha256Hex(canonicalizeJson(serialized));
}

export function normalizeProvenanceIdentity(raw: string | null | undefined): string {
  return (raw ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function normalizeProvenanceSymbol(raw: string | null | undefined): string {
  return (raw ?? '').trim().toUpperCase().replace(/[^A-Z0-9._-]/g, '');
}

function freezeRecord(record: TrustedSeriesProvenanceRecord): TrustedSeriesProvenanceRecord {
  const frozenLayers = Object.freeze([...record.sourceLayers]);
  const frozenVolume = record.verifiedVolumeSemantics
    ? Object.freeze({ ...record.verifiedVolumeSemantics })
    : null;
  const frozenResampling = record.resamplingRelation
    ? Object.freeze({ ...record.resamplingRelation })
    : null;
  return Object.freeze({
    ...record,
    sourceLayers: frozenLayers,
    verifiedVolumeSemantics: frozenVolume,
    resamplingRelation: frozenResampling,
  });
}

function isBarImported(bar: Bar): boolean {
  return (
    bar.sourceLayer === 'csv' ||
    bar.marketType === 'csv' ||
    bar.volumeClass === 'IMPORTED_FILE' ||
    bar.deltaProvenance === 'IMPORTED_TAKER_BASE'
  );
}

function isBarSynthetic(bar: Bar): boolean {
  return (
    bar.sourceLayer === 'synthetic' ||
    bar.marketType === 'synthetic' ||
    bar.volumeClass === 'SYNTHETIC_DEMO' ||
    bar.deltaProvenance === 'SYNTHETIC'
  );
}

function marketTypeToProviderIdLocal(marketType: MarketType): MarketDataProviderId {
  if (marketType === 'usdm') return 'binance-usdm';
  if (marketType === 'coinm') return 'binance-coinm';
  if (marketType === 'forex') return 'mevo-forex';
  if (marketType === 'equity') return 'mevo-equities';
  if (marketType === 'etf') return 'mevo-etfs';
  if (marketType === 'index') return 'mevo-indices';
  if (marketType === 'commodity') return 'mevo-commodities';
  if (marketType === 'synthetic') return 'synthetic-demo';
  if (marketType === 'csv') return 'local-csv';
  return 'binance-spot';
}

function inspectDirectBinanceBars(
  bars: readonly Bar[],
  marketType: BinanceProvenanceMarket,
  expectedSeriesType: SeriesType,
  expectedContractType: ContinuousContractType | null
): {
  sourceLayers: string[];
  hasMixedSourceLayers: boolean;
  directSourceLayer: DirectSourceLayer | null;
  hasImportedOrSynthetic: boolean;
  sourceTier: ProvenanceSourceTier;
  verified: boolean;
  unverifiedReason: string | null;
} {
  const layerSet = new Set<string>();
  const seriesTypeSet = new Set<string>();
  const contractTypeSet = new Set<string>();
  let hasImported = false;
  let hasSynthetic = false;
  let hasNonDirectLayer = false;
  let hasConflictingMarket = false;
  let hasConflictingVolClass = false;
  let hasConflictingSeriesIdentity = false;

  const expectedVolClass =
    marketType === 'coinm' ? 'ACTUAL_EXCHANGE_CONTRACT' : 'ACTUAL_EXCHANGE_BASE';

  for (const b of bars) {
    if (isBarImported(b)) hasImported = true;
    if (isBarSynthetic(b)) hasSynthetic = true;
    const layer = b.sourceLayer ?? 'unknown';
    layerSet.add(layer);
    if (!DIRECT_VERIFIED_LAYERS.has(layer)) {
      hasNonDirectLayer = true;
    }
    if (b.marketType && b.marketType !== marketType) {
      hasConflictingMarket = true;
    }
    if (b.volumeClass && b.volumeClass !== expectedVolClass) {
      hasConflictingVolClass = true;
    }

    seriesTypeSet.add(b.seriesType ?? 'unset');
    contractTypeSet.add(b.contractType ?? 'none');
    if (expectedSeriesType === 'continuous') {
      if (b.seriesType !== 'continuous' || b.contractType !== expectedContractType) {
        hasConflictingSeriesIdentity = true;
      }
    } else {
      if (
        (b.seriesType !== undefined && b.seriesType !== 'kline') ||
        b.contractType !== undefined
      ) {
        hasConflictingSeriesIdentity = true;
      }
    }
  }

  if (seriesTypeSet.size > 1 || contractTypeSet.size > 1) {
    hasConflictingSeriesIdentity = true;
  }

  const sourceLayers = Array.from(layerSet).sort();
  const hasMixedSourceLayers = sourceLayers.length > 1;
  const hasImportedOrSynthetic = hasImported || hasSynthetic;

  if (hasImportedOrSynthetic) {
    return {
      sourceLayers,
      hasMixedSourceLayers,
      directSourceLayer: null,
      hasImportedOrSynthetic: true,
      sourceTier: hasImported ? 'imported_csv' : 'synthetic_demo',
      verified: false,
      unverifiedReason: hasImported
        ? 'Series contains imported CSV/file bars and cannot qualify as verified exchange provenance.'
        : 'Series contains synthetic/demo bars and cannot qualify as verified exchange provenance.',
    };
  }
  if (hasConflictingMarket) {
    return {
      sourceLayers,
      hasMixedSourceLayers,
      directSourceLayer: null,
      hasImportedOrSynthetic: false,
      sourceTier: 'mixed_unverified',
      verified: false,
      unverifiedReason: `Series contains bars with marketType conflicting with "${marketType}".`,
    };
  }
  if (hasConflictingSeriesIdentity) {
    return {
      sourceLayers,
      hasMixedSourceLayers,
      directSourceLayer: null,
      hasImportedOrSynthetic: false,
      sourceTier: 'mixed_unverified',
      verified: false,
      unverifiedReason: `Series contains mixed or conflicting seriesType/contractType bars (expected "${expectedSeriesType}" / "${expectedContractType ?? 'none'}").`,
    };
  }
  if (hasConflictingVolClass) {
    return {
      sourceLayers,
      hasMixedSourceLayers,
      directSourceLayer: null,
      hasImportedOrSynthetic: false,
      sourceTier: 'mixed_unverified',
      verified: false,
      unverifiedReason: `Series contains bars whose volumeClass conflicts with expected "${expectedVolClass}".`,
    };
  }
  if (hasNonDirectLayer) {
    return {
      sourceLayers,
      hasMixedSourceLayers,
      directSourceLayer: null,
      hasImportedOrSynthetic: false,
      sourceTier: 'mixed_unverified',
      verified: false,
      unverifiedReason: `Series includes non-direct or unknown source layers (${sourceLayers.join(', ')}).`,
    };
  }

  const singleLayer =
    sourceLayers.length === 1 && DIRECT_VERIFIED_LAYERS.has(sourceLayers[0])
      ? (sourceLayers[0] as DirectSourceLayer)
      : null;

  const sourceTier: ProvenanceSourceTier =
    singleLayer === 'archive'
      ? 'binance_archive'
      : singleLayer === 'rest'
        ? 'binance_rest'
        : singleLayer === 'ws'
          ? 'binance_ws'
          : 'binance_hybrid';

  return {
    sourceLayers,
    hasMixedSourceLayers,
    directSourceLayer: singleLayer,
    hasImportedOrSynthetic: false,
    sourceTier,
    verified: true,
    unverifiedReason: null,
  };
}

/**
 * Internal pipeline registration for direct Binance bar series loaded through
 * `BaseBinanceAdapter`, `MarketDataAdapter`, or `BinanceWsStreamClient`.
 *
 * When `previousParents` are supplied (merges, backfill, WS updates, gap fills),
 * EVERY non-empty parent array must already carry valid verified provenance for
 * the exact same Binance market, symbol, and timeframe; otherwise the resulting
 * series is recorded as `mixed_unverified` (`verificationStatus: 'unverified'`).
 */
export function recordBinanceDirectSeriesProvenance(params: {
  bars: readonly Bar[];
  marketType: BinanceProvenanceMarket;
  symbol: string;
  timeframe: Timeframe;
  pair?: string | null;
  seriesType?: SeriesType;
  contractType?: ContinuousContractType | null;
  previousParents?: ReadonlyArray<readonly Bar[]>;
}): TrustedSeriesProvenanceRecord | null {
  const { bars, marketType, symbol, timeframe, previousParents } = params;
  if (!bars.length) return null;

  const expectedSeriesType: SeriesType = params.seriesType ?? 'kline';
  const expectedContractType: ContinuousContractType | null = params.contractType ?? null;
  const spec = BINANCE_PROVIDER_SPECS[marketType];
  const normSym = normalizeProvenanceSymbol(symbol);
  const normPairRaw = params.pair ? normalizeProvenanceSymbol(params.pair) : '';
  const normPair =
    expectedSeriesType === 'continuous'
      ? (normPairRaw.length > 0 ? normPairRaw : null)
      : null;
  const digest = computeBarsSeriesDigest(bars);

  let identityParamError: string | null = null;
  if (expectedSeriesType === 'continuous') {
    if (marketType !== 'usdm' && marketType !== 'coinm') {
      identityParamError = `Continuous contract series is not valid for Binance marketType "${marketType}".`;
    } else if (!normPair) {
      identityParamError = 'Continuous contract series requires a valid non-empty pair identity.';
    } else if (!expectedContractType || !VALID_CONTRACT_TYPE_SET.has(expectedContractType)) {
      identityParamError = 'Continuous contract series requires a valid contractType (PERPETUAL, CURRENT_QUARTER, or NEXT_QUARTER).';
    }
  } else if (expectedContractType !== null) {
    identityParamError = `Regular kline series cannot carry continuous contractType "${expectedContractType}".`;
  } else if (normPairRaw.length > 0) {
    identityParamError = `Regular kline series cannot carry continuous pair "${normPairRaw}".`;
  }

  const barCheck = inspectDirectBinanceBars(
    bars,
    marketType,
    expectedSeriesType,
    expectedContractType
  );

  let parentFailureReason: string | null = null;
  let parentImportedOrSynthetic = false;
  let parentHadMixedLayers = false;
  const combinedLayers = new Set<string>(barCheck.sourceLayers);

  if (previousParents && previousParents.length > 0) {
    for (const parent of previousParents) {
      if (!parent.length) continue;
      const pCheck = resolveTrustedSeriesProvenance(parent);
      if (!pCheck.registered || !pCheck.valid || !pCheck.record) {
        parentFailureReason =
          pCheck.reason || 'A merged parent series lacked valid registered provenance.';
        break;
      }
      if (pCheck.record.hasImportedOrSynthetic) {
        parentImportedOrSynthetic = true;
        parentFailureReason =
          'A merged parent series originated from imported or synthetic data.';
        break;
      }
      if (pCheck.record.verificationStatus !== 'verified') {
        parentFailureReason =
          pCheck.record.unverifiedReason || 'A merged parent series is unverified.';
        break;
      }
      if (
        pCheck.record.providerId !== spec.providerId ||
        pCheck.record.marketType !== marketType ||
        normalizeProvenanceSymbol(pCheck.record.symbol) !== normSym ||
        pCheck.record.timeframe !== timeframe ||
        pCheck.record.seriesType !== expectedSeriesType ||
        pCheck.record.contractType !== expectedContractType ||
        (expectedSeriesType === 'continuous' &&
          (normalizeProvenanceSymbol(pCheck.record.pair) || normalizeProvenanceSymbol(pCheck.record.symbol)) !==
            (normPair || normSym))
      ) {
        parentFailureReason =
          'A merged parent series provenance did not match the target provider, symbol, marketType, timeframe, seriesType, or contractType.';
        break;
      }
      if (pCheck.record.hasMixedSourceLayers) parentHadMixedLayers = true;
      for (const l of pCheck.record.sourceLayers) combinedLayers.add(l);
    }
  }

  const allLayers = Array.from(combinedLayers).sort();
  const hasImportedOrSynthetic = barCheck.hasImportedOrSynthetic || parentImportedOrSynthetic;
  const verified =
    identityParamError === null &&
    barCheck.verified &&
    parentFailureReason === null &&
    normSym.length > 0 &&
    VALID_TIMEFRAME_SET.has(timeframe);
  const hasMixedSourceLayers = barCheck.hasMixedSourceLayers || parentHadMixedLayers || allLayers.length > 1;
  const unverifiedReason = !normSym
    ? 'Missing instrument symbol for series provenance.'
    : !VALID_TIMEFRAME_SET.has(timeframe)
      ? `Invalid timeframe "${timeframe}" for series provenance.`
      : identityParamError ?? parentFailureReason ?? barCheck.unverifiedReason;

  const singleDirect =
    verified && allLayers.length === 1 && DIRECT_VERIFIED_LAYERS.has(allLayers[0])
      ? (allLayers[0] as DirectSourceLayer)
      : null;

  const sourceTier: ProvenanceSourceTier = !verified
    ? hasImportedOrSynthetic
      ? barCheck.sourceTier === 'imported_csv' || barCheck.sourceTier === 'synthetic_demo'
        ? barCheck.sourceTier
        : 'mixed_unverified'
      : 'mixed_unverified'
    : singleDirect === 'archive'
      ? 'binance_archive'
      : singleDirect === 'rest'
        ? 'binance_rest'
        : singleDirect === 'ws'
          ? 'binance_ws'
          : 'binance_hybrid';

  const record = freezeRecord({
    version: PROVENANCE_RECORD_VERSION,
    providerId: spec.providerId,
    providerLabel: spec.providerLabel,
    exchange: spec.exchange,
    symbol: normSym,
    pair: normPair,
    marketType,
    timeframe,
    sourceTimeframe: timeframe,
    seriesType: expectedSeriesType,
    contractType: expectedContractType,
    sourceTier,
    lineageKind: 'direct',
    verificationStatus: verified ? 'verified' : 'unverified',
    sourceLayers: allLayers,
    directSourceLayer: singleDirect,
    hasMixedSourceLayers,
    hasImportedOrSynthetic,
    providerCapabilityIdentity: spec.capabilityIdentity,
    verifiedVolumeSemantics: verified ? spec.volumeSemantics : null,
    seriesDigest: digest,
    parentSeriesDigest: null,
    resamplingRelation: null,
    unverifiedReason,
  });

  SERIES_PROVENANCE_REGISTRY.set(bars, record);
  DERIVED_PARENT_ARRAY_REFS.delete(bars);
  return record;
}

/**
 * Internal pipeline registration for derived/resampled series produced by
 * `MarketDataAdapter`, `BaseBinanceAdapter`, or `applyLiveBarUpdate()` (when
 * given a bar verified from the internal `BinanceWsStreamClient` stream path).
 *
 * Strictly requires `parentBars` to already hold valid, verified, non-imported,
 * non-synthetic provenance in this registry, and verifies live parent digest,
 * strict timeframe escalation (`TF_MS[targetTf] > TF_MS[baseTf]`), and bar sanity.
 * Caller-supplied objects are never accepted.
 */
export function recordResampledSeriesProvenance(params: {
  parentBars: readonly Bar[];
  derivedBars: readonly Bar[];
  baseTimeframe: Timeframe;
  targetTimeframe: Timeframe;
}): TrustedSeriesProvenanceRecord | null {
  const { parentBars, derivedBars, baseTimeframe, targetTimeframe } = params;
  if (!derivedBars.length) return null;

  const parentCheck = resolveTrustedSeriesProvenance(parentBars);
  if (!parentCheck.registered || !parentCheck.valid || !parentCheck.record) {
    return null;
  }
  const pRec = parentCheck.record;
  if (pRec.verificationStatus !== 'verified' || pRec.hasImportedOrSynthetic) {
    return null;
  }
  if (!VALID_TIMEFRAME_SET.has(baseTimeframe) || !VALID_TIMEFRAME_SET.has(targetTimeframe)) {
    return null;
  }
  if (pRec.timeframe !== baseTimeframe) {
    return null;
  }
  if (!(TF_MS[targetTimeframe] > TF_MS[baseTimeframe])) {
    return null;
  }

  for (const b of derivedBars) {
    if (isBarImported(b) || isBarSynthetic(b)) return null;
    if (b.marketType && b.marketType !== pRec.marketType) return null;
    if (pRec.seriesType === 'continuous') {
      if (b.seriesType !== 'continuous' || b.contractType !== pRec.contractType) return null;
    } else if ((b.seriesType !== undefined && b.seriesType !== 'kline') || b.contractType !== undefined) {
      return null;
    }
    const layer = b.sourceLayer ?? 'unknown';
    if (layer !== 'resampled' && !DIRECT_VERIFIED_LAYERS.has(layer)) return null;
  }

  const derivedDigest = computeBarsSeriesDigest(derivedBars);
  const record = freezeRecord({
    version: PROVENANCE_RECORD_VERSION,
    providerId: pRec.providerId,
    providerLabel: pRec.providerLabel,
    exchange: pRec.exchange,
    symbol: pRec.symbol,
    pair: pRec.pair,
    marketType: pRec.marketType,
    timeframe: targetTimeframe,
    sourceTimeframe: pRec.sourceTimeframe,
    seriesType: pRec.seriesType,
    contractType: pRec.contractType,
    sourceTier: 'resampled_derived',
    lineageKind: 'derived',
    verificationStatus: 'verified',
    sourceLayers: pRec.sourceLayers,
    directSourceLayer: null,
    hasMixedSourceLayers: pRec.hasMixedSourceLayers,
    hasImportedOrSynthetic: false,
    providerCapabilityIdentity: pRec.providerCapabilityIdentity,
    verifiedVolumeSemantics: pRec.verifiedVolumeSemantics,
    seriesDigest: derivedDigest,
    parentSeriesDigest: pRec.seriesDigest,
    resamplingRelation: {
      baseTimeframe,
      targetTimeframe,
      parentSeriesDigest: pRec.seriesDigest,
    },
    unverifiedReason: null,
  });

  SERIES_PROVENANCE_REGISTRY.set(derivedBars, record);
  DERIVED_PARENT_ARRAY_REFS.set(derivedBars, parentBars);
  return record;
}

/**
 * Internal pipeline registration for `/api/market-data/bars` multi-asset responses.
 * Always recorded as unverified volume semantics until a specific exchange-attested
 * adapter establishes verifiable traded-volume provenance (never trusts caller
 * `evidenceEligible` or `volumeUnit` strings alone).
 */
export function recordMultiAssetSeriesProvenance(params: {
  bars: readonly Bar[];
  symbol: string;
  marketType: MarketType;
  exchangeLabel: string;
  timeframe: Timeframe;
  sourceTier: 'broker' | 'mevo_market_data' | 'demo_sample' | 'unavailable';
  isDerivedTimeframe?: boolean;
  derivedFrom?: Timeframe | null;
}): TrustedSeriesProvenanceRecord | null {
  const { bars, symbol, marketType, exchangeLabel, timeframe, sourceTier, isDerivedTimeframe } =
    params;
  if (!bars.length) return null;

  const isDemo =
    sourceTier === 'demo_sample' ||
    bars.some((b) => isBarSynthetic(b));
  const isImported = bars.some((b) => isBarImported(b));
  const mappedTier: ProvenanceSourceTier = isDemo
    ? 'synthetic_demo'
    : isImported
      ? 'imported_csv'
      : sourceTier === 'broker'
        ? 'multi_asset_broker'
        : sourceTier === 'mevo_market_data'
          ? 'multi_asset_mevo'
          : 'unknown';

  const layerSet = new Set<string>();
  for (const b of bars) layerSet.add(b.sourceLayer ?? 'unknown');

  const record = freezeRecord({
    version: PROVENANCE_RECORD_VERSION,
    providerId: marketTypeToProviderIdLocal(marketType),
    providerLabel: 'MEVO Market Data',
    exchange: exchangeLabel || marketType.toUpperCase(),
    symbol: normalizeProvenanceSymbol(symbol),
    pair: null,
    marketType,
    timeframe,
    sourceTimeframe: params.derivedFrom ?? timeframe,
    seriesType: 'kline',
    contractType: null,
    sourceTier: mappedTier,
    lineageKind: isDerivedTimeframe ? 'derived' : 'direct',
    verificationStatus: 'unverified',
    sourceLayers: Array.from(layerSet).sort(),
    directSourceLayer: null,
    hasMixedSourceLayers: layerSet.size > 1,
    hasImportedOrSynthetic: isDemo || isImported,
    providerCapabilityIdentity: `multi-asset:${sourceTier}:unverified-volume-v1`,
    verifiedVolumeSemantics: null,
    seriesDigest: computeBarsSeriesDigest(bars),
    parentSeriesDigest: null,
    resamplingRelation: null,
    unverifiedReason: isDemo
      ? 'Multi-asset series is marked demo/sample data and is not verified exchange data.'
      : 'Multi-asset backend feed does not provide independently verified exchange volume provenance.',
  });

  SERIES_PROVENANCE_REGISTRY.set(bars, record);
  DERIVED_PARENT_ARRAY_REFS.delete(bars);
  return record;
}

/**
 * Internal pipeline registration for user-imported CSV/JSON series.
 */
export function recordImportedCsvSeriesProvenance(params: {
  bars: readonly Bar[];
  symbol: string;
  timeframe: Timeframe;
}): TrustedSeriesProvenanceRecord | null {
  const { bars, symbol, timeframe } = params;
  if (!bars.length) return null;

  const record = freezeRecord({
    version: PROVENANCE_RECORD_VERSION,
    providerId: 'local-csv',
    providerLabel: 'Local CSV/JSON Import',
    exchange: 'USER-FILE',
    symbol: normalizeProvenanceSymbol(symbol),
    pair: null,
    marketType: 'csv',
    timeframe,
    sourceTimeframe: timeframe,
    seriesType: 'kline',
    contractType: null,
    sourceTier: 'imported_csv',
    lineageKind: 'direct',
    verificationStatus: 'unverified',
    sourceLayers: ['csv'],
    directSourceLayer: null,
    hasMixedSourceLayers: false,
    hasImportedOrSynthetic: true,
    providerCapabilityIdentity: 'local-csv:user-file:unverified-v1',
    verifiedVolumeSemantics: null,
    seriesDigest: computeBarsSeriesDigest(bars),
    parentSeriesDigest: null,
    resamplingRelation: null,
    unverifiedReason: 'Imported CSV/JSON file series is not independently verified exchange data.',
  });

  SERIES_PROVENANCE_REGISTRY.set(bars, record);
  DERIVED_PARENT_ARRAY_REFS.delete(bars);
  return record;
}

/**
 * Internal pipeline registration for synthetic research demo series.
 */
export function recordSyntheticSeriesProvenance(params: {
  bars: readonly Bar[];
  symbol: string;
  exchange: string;
  timeframe: Timeframe;
}): TrustedSeriesProvenanceRecord | null {
  const { bars, symbol, exchange, timeframe } = params;
  if (!bars.length) return null;

  const record = freezeRecord({
    version: PROVENANCE_RECORD_VERSION,
    providerId: 'synthetic-demo',
    providerLabel: 'MEVO Synthetic Research Adapter (DEMO ONLY)',
    exchange: exchange || 'SYNTH-SIM',
    symbol: normalizeProvenanceSymbol(symbol),
    pair: null,
    marketType: 'synthetic',
    timeframe,
    sourceTimeframe: timeframe,
    seriesType: 'kline',
    contractType: null,
    sourceTier: 'synthetic_demo',
    lineageKind: 'direct',
    verificationStatus: 'unverified',
    sourceLayers: ['synthetic'],
    directSourceLayer: null,
    hasMixedSourceLayers: false,
    hasImportedOrSynthetic: true,
    providerCapabilityIdentity: 'synthetic-demo:prng:non-live-v1',
    verifiedVolumeSemantics: null,
    seriesDigest: computeBarsSeriesDigest(bars),
    parentSeriesDigest: null,
    resamplingRelation: null,
    unverifiedReason: 'Synthetic/demo generated series does not represent real exchange market data.',
  });

  SERIES_PROVENANCE_REGISTRY.set(bars, record);
  DERIVED_PARENT_ARRAY_REFS.delete(bars);
  return record;
}

/**
 * Read-only provenance lookup with live SHA-256 content-digest revalidation.
 * Fails closed whenever the array is unregistered, modified after registration,
 * or derived from a parent base array that was subsequently modified or invalidated.
 */
export function resolveTrustedSeriesProvenance(
  bars: readonly Bar[]
): TrustedSeriesProvenanceCheck {
  if (!Array.isArray(bars) || bars.length === 0) {
    return Object.freeze({
      registered: false,
      valid: false,
      record: null,
      reason: 'Series array is empty or invalid.',
    });
  }

  const record = SERIES_PROVENANCE_REGISTRY.get(bars);
  if (!record) {
    return Object.freeze({
      registered: false,
      valid: false,
      record: null,
      reason: 'Series array has no registered provenance from a trusted internal market-data adapter.',
    });
  }

  const currentDigest = computeBarsSeriesDigest(bars);
  if (currentDigest !== record.seriesDigest) {
    return Object.freeze({
      registered: true,
      valid: false,
      record: null,
      reason: 'Registered series content digest no longer matches current bar contents (array was modified after registration).',
    });
  }

  if (record.lineageKind === 'derived') {
    const rel = record.resamplingRelation;
    if (
      !rel ||
      !record.parentSeriesDigest ||
      rel.parentSeriesDigest !== record.parentSeriesDigest ||
      !VALID_TIMEFRAME_SET.has(rel.baseTimeframe) ||
      !VALID_TIMEFRAME_SET.has(rel.targetTimeframe) ||
      !(TF_MS[rel.targetTimeframe] > TF_MS[rel.baseTimeframe]) ||
      rel.targetTimeframe !== record.timeframe
    ) {
      return Object.freeze({
        registered: true,
        valid: false,
        record: null,
        reason: 'Derived series resampling lineage record is incomplete or inconsistent.',
      });
    }

    const parentRef = DERIVED_PARENT_ARRAY_REFS.get(bars);
    if (parentRef) {
      const parentCheck = resolveTrustedSeriesProvenance(parentRef);
      const normRecPair = normalizeProvenanceSymbol(record.pair) || null;
      const normParentPair = parentCheck.record
        ? normalizeProvenanceSymbol(parentCheck.record.pair) || null
        : null;
      if (
        !parentCheck.registered ||
        !parentCheck.valid ||
        !parentCheck.record ||
        parentCheck.record.seriesDigest !== record.parentSeriesDigest ||
        parentCheck.record.verificationStatus !== 'verified' ||
        parentCheck.record.hasImportedOrSynthetic ||
        parentCheck.record.providerId !== record.providerId ||
        normalizeProvenanceSymbol(parentCheck.record.symbol) !== normalizeProvenanceSymbol(record.symbol) ||
        normParentPair !== normRecPair ||
        parentCheck.record.marketType !== record.marketType ||
        parentCheck.record.timeframe !== rel.baseTimeframe ||
        parentCheck.record.seriesType !== record.seriesType ||
        parentCheck.record.contractType !== record.contractType
      ) {
        return Object.freeze({
          registered: true,
          valid: false,
          record: null,
          reason: 'Parent base series for this resampled series is no longer valid or its digest/identity changed after resampling.',
        });
      }
    }
  }

  return Object.freeze({
    registered: true,
    valid: true,
    record,
    reason: record.verificationStatus === 'verified' ? null : record.unverifiedReason,
  });
}
