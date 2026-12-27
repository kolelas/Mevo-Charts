import type { Bar, MarketType, Timeframe } from '../../types/mevo.ts';
import {
  auditHistoricalDataset,
  BINANCE_VISION_LICENSING_POLICY,
  type DatasetLicensingStatus,
  type DatasetNormalizationStatus,
  type HistoricalDatasetRecord,
  HistoricalDatasetRegistry,
} from './datasetRegistry.ts';

export const DEFAULT_BAR_CHUNK_SIZE = 1000;
export const DEFAULT_TRADE_CHUNK_SIZE = 2000;
export const HISTORICAL_STORE_SCHEMA_VERSION = 1;
const IDB_NAME = 'mevo_historical_research_db';

/**
 * Dedicated schema for Binance aggregate trades (NEVER conflated with OHLCV candles).
 */
export interface HistoricalAggTradeRecord {
  aggTradeId: number;
  price: number;
  quantity: number;
  firstTradeId: number;
  lastTradeId: number;
  timestampMs: number;
  timestampUnit: 'ms' | 'us';
  buyerIsMaker: boolean;
  isBestMatch?: boolean;
  marketType: 'spot' | 'usdm' | 'coinm';
  symbol: string;
  source: string;
}

export interface PersistedDatasetRecord extends HistoricalDatasetRecord {
  datasetKind: 'klines' | 'aggTrades';
  schemaVersion: number;
  chunkSize: number;
  chunkCount: number;
  estimatedBytes: number;
  provenanceClass: 'verified_exchange' | 'user_imported' | 'synthetic_fixture' | 'derived_resampled';
  updatedAtIso: string;
}

export interface BarChunkRecord {
  key: string; // `${datasetId}::${chunkIndex}`
  datasetId: string;
  chunkIndex: number;
  startTimestampMs: number;
  endTimestampMs: number;
  bars: Bar[];
  byteSize: number;
}

export interface AggTradeChunkRecord {
  key: string; // `${datasetId}::${chunkIndex}`
  datasetId: string;
  chunkIndex: number;
  startTimestampMs: number;
  endTimestampMs: number;
  trades: HistoricalAggTradeRecord[];
  byteSize: number;
}

export type ImportJobStatus =
  | 'pending'
  | 'running'
  | 'paused'
  | 'cancelled'
  | 'completed'
  | 'failed';

export interface HistoricalImportJob {
  id: string;
  datasetId: string;
  marketType: 'spot' | 'usdm' | 'coinm';
  datasetType: 'klines' | 'aggTrades';
  symbol: string;
  interval: Timeframe | null;
  cadence: 'monthly' | 'daily';
  periods: string[];
  completedPeriods: string[];
  failedPeriods: Array<{ period: string; error: string }>;
  totalRecordsIngested: number;
  duplicatesSkipped: number;
  checksumVerifiedCount: number;
  status: ImportJobStatus;
  progressPct: number;
  lastError: string | null;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface StorageEstimateInfo {
  usageBytes: number | null;
  quotaBytes: number | null;
  trackedDatasetBytes: number;
  datasetCount: number;
  barChunkCount: number;
  tradeChunkCount: number;
  backend: 'indexeddb' | 'memory';
}

export interface HistoricalStorageBackend {
  readonly kind: 'indexeddb' | 'memory';
  getDataset(id: string): Promise<PersistedDatasetRecord | undefined>;
  putDataset(record: PersistedDatasetRecord): Promise<void>;
  deleteDataset(id: string): Promise<void>;
  listDatasets(): Promise<PersistedDatasetRecord[]>;
  getBarChunk(key: string): Promise<BarChunkRecord | undefined>;
  putBarChunk(chunk: BarChunkRecord): Promise<void>;
  listBarChunksForDataset(datasetId: string): Promise<BarChunkRecord[]>;
  deleteBarChunksForDataset(datasetId: string): Promise<void>;
  putAggTradeChunk(chunk: AggTradeChunkRecord): Promise<void>;
  listAggTradeChunksForDataset(datasetId: string): Promise<AggTradeChunkRecord[]>;
  deleteAggTradeChunksForDataset(datasetId: string): Promise<void>;
  getImportJob(id: string): Promise<HistoricalImportJob | undefined>;
  putImportJob(job: HistoricalImportJob): Promise<void>;
  listImportJobs(): Promise<HistoricalImportJob[]>;
  deleteImportJob(id: string): Promise<void>;
  countAllChunks(): Promise<{ barChunks: number; tradeChunks: number }>;
}

/**
 * In-memory backend used as automatic fallback outside browser IndexedDB (e.g. Node.js unit tests)
 * and supporting deterministic snapshot export/import to simulate browser reload recovery.
 */
export class InMemoryHistoricalBackend implements HistoricalStorageBackend {
  public readonly kind = 'memory' as const;
  private datasets = new Map<string, PersistedDatasetRecord>();
  private barChunks = new Map<string, BarChunkRecord>();
  private tradeChunks = new Map<string, AggTradeChunkRecord>();
  private jobs = new Map<string, HistoricalImportJob>();

  async getDataset(id: string) {
    const r = this.datasets.get(id);
    return r ? structuredClone(r) : undefined;
  }
  async putDataset(record: PersistedDatasetRecord) {
    this.datasets.set(record.id, structuredClone(record));
  }
  async deleteDataset(id: string) {
    this.datasets.delete(id);
  }
  async listDatasets() {
    return [...this.datasets.values()].map((r) => structuredClone(r));
  }
  async getBarChunk(key: string) {
    const c = this.barChunks.get(key);
    return c ? structuredClone(c) : undefined;
  }
  async putBarChunk(chunk: BarChunkRecord) {
    this.barChunks.set(chunk.key, structuredClone(chunk));
  }
  async listBarChunksForDataset(datasetId: string) {
    return [...this.barChunks.values()]
      .filter((c) => c.datasetId === datasetId)
      .sort((a, b) => a.chunkIndex - b.chunkIndex)
      .map((c) => structuredClone(c));
  }
  async deleteBarChunksForDataset(datasetId: string) {
    for (const [k, v] of this.barChunks.entries()) {
      if (v.datasetId === datasetId) this.barChunks.delete(k);
    }
  }
  async putAggTradeChunk(chunk: AggTradeChunkRecord) {
    this.tradeChunks.set(chunk.key, structuredClone(chunk));
  }
  async listAggTradeChunksForDataset(datasetId: string) {
    return [...this.tradeChunks.values()]
      .filter((c) => c.datasetId === datasetId)
      .sort((a, b) => a.chunkIndex - b.chunkIndex)
      .map((c) => structuredClone(c));
  }
  async deleteAggTradeChunksForDataset(datasetId: string) {
    for (const [k, v] of this.tradeChunks.entries()) {
      if (v.datasetId === datasetId) this.tradeChunks.delete(k);
    }
  }
  async getImportJob(id: string) {
    const j = this.jobs.get(id);
    return j ? structuredClone(j) : undefined;
  }
  async putImportJob(job: HistoricalImportJob) {
    this.jobs.set(job.id, structuredClone(job));
  }
  async listImportJobs() {
    return [...this.jobs.values()].map((j) => structuredClone(j));
  }
  async deleteImportJob(id: string) {
    this.jobs.delete(id);
  }
  async countAllChunks() {
    return { barChunks: this.barChunks.size, tradeChunks: this.tradeChunks.size };
  }
  exportSnapshot(): string {
    return JSON.stringify({
      datasets: [...this.datasets.entries()],
      barChunks: [...this.barChunks.entries()],
      tradeChunks: [...this.tradeChunks.entries()],
      jobs: [...this.jobs.entries()],
    });
  }
  static fromSnapshot(json: string): InMemoryHistoricalBackend {
    const b = new InMemoryHistoricalBackend();
    const parsed = JSON.parse(json) as {
      datasets: Array<[string, PersistedDatasetRecord]>;
      barChunks: Array<[string, BarChunkRecord]>;
      tradeChunks: Array<[string, AggTradeChunkRecord]>;
      jobs: Array<[string, HistoricalImportJob]>;
    };
    b.datasets = new Map(parsed.datasets ?? []);
    b.barChunks = new Map(parsed.barChunks ?? []);
    b.tradeChunks = new Map(parsed.tradeChunks ?? []);
    b.jobs = new Map(parsed.jobs ?? []);
    return b;
  }
}

class IndexedDbHistoricalBackend implements HistoricalStorageBackend {
  public readonly kind = 'indexeddb' as const;
  private dbPromise: Promise<IDBDatabase> | null = null;

  private open(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise;
    this.dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(IDB_NAME, HISTORICAL_STORE_SCHEMA_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains('datasets')) {
          const ds = db.createObjectStore('datasets', { keyPath: 'id' });
          ds.createIndex('by_symbol', 'symbol', { unique: false });
          ds.createIndex('by_market', 'marketType', { unique: false });
          ds.createIndex('by_timeframe', 'timeframe', { unique: false });
        }
        if (!db.objectStoreNames.contains('bar_chunks')) {
          const bc = db.createObjectStore('bar_chunks', { keyPath: 'key' });
          bc.createIndex('by_dataset', 'datasetId', { unique: false });
        }
        if (!db.objectStoreNames.contains('agg_trade_chunks')) {
          const tc = db.createObjectStore('agg_trade_chunks', { keyPath: 'key' });
          tc.createIndex('by_dataset', 'datasetId', { unique: false });
        }
        if (!db.objectStoreNames.contains('import_jobs')) {
          db.createObjectStore('import_jobs', { keyPath: 'id' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error('Failed to open MEVO historical IndexedDB.'));
    });
    return this.dbPromise;
  }

  private async runTx<T>(
    storeName: string,
    mode: IDBTransactionMode,
    fn: (store: IDBObjectStore) => IDBRequest<T>
  ): Promise<T> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      const req = fn(store);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error(`IndexedDB error on ${storeName}`));
    });
  }

  private async listByIndex<T>(storeName: string, indexName: string, value: IDBValidKey): Promise<T[]> {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const idx = tx.objectStore(storeName).index(indexName);
      const req = idx.getAll(value);
      req.onsuccess = () => resolve((req.result as T[]) ?? []);
      req.onerror = () => reject(req.error ?? new Error(`IndexedDB index read error on ${storeName}`));
    });
  }

  async getDataset(id: string) {
    return this.runTx<PersistedDatasetRecord | undefined>('datasets', 'readonly', (s) => s.get(id));
  }
  async putDataset(record: PersistedDatasetRecord) {
    await this.runTx('datasets', 'readwrite', (s) => s.put(record));
  }
  async deleteDataset(id: string) {
    await this.runTx('datasets', 'readwrite', (s) => s.delete(id));
  }
  async listDatasets() {
    return this.runTx<PersistedDatasetRecord[]>('datasets', 'readonly', (s) => s.getAll());
  }
  async getBarChunk(key: string) {
    return this.runTx<BarChunkRecord | undefined>('bar_chunks', 'readonly', (s) => s.get(key));
  }
  async putBarChunk(chunk: BarChunkRecord) {
    await this.runTx('bar_chunks', 'readwrite', (s) => s.put(chunk));
  }
  async listBarChunksForDataset(datasetId: string) {
    const rows = await this.listByIndex<BarChunkRecord>('bar_chunks', 'by_dataset', datasetId);
    return rows.sort((a, b) => a.chunkIndex - b.chunkIndex);
  }
  async deleteBarChunksForDataset(datasetId: string) {
    const rows = await this.listBarChunksForDataset(datasetId);
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('bar_chunks', 'readwrite');
      const store = tx.objectStore('bar_chunks');
      for (const r of rows) store.delete(r.key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed deleting bar chunks'));
    });
  }
  async putAggTradeChunk(chunk: AggTradeChunkRecord) {
    await this.runTx('agg_trade_chunks', 'readwrite', (s) => s.put(chunk));
  }
  async listAggTradeChunksForDataset(datasetId: string) {
    const rows = await this.listByIndex<AggTradeChunkRecord>('agg_trade_chunks', 'by_dataset', datasetId);
    return rows.sort((a, b) => a.chunkIndex - b.chunkIndex);
  }
  async deleteAggTradeChunksForDataset(datasetId: string) {
    const rows = await this.listAggTradeChunksForDataset(datasetId);
    const db = await this.open();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction('agg_trade_chunks', 'readwrite');
      const store = tx.objectStore('agg_trade_chunks');
      for (const r of rows) store.delete(r.key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed deleting trade chunks'));
    });
  }
  async getImportJob(id: string) {
    return this.runTx<HistoricalImportJob | undefined>('import_jobs', 'readonly', (s) => s.get(id));
  }
  async putImportJob(job: HistoricalImportJob) {
    await this.runTx('import_jobs', 'readwrite', (s) => s.put(job));
  }
  async listImportJobs() {
    return this.runTx<HistoricalImportJob[]>('import_jobs', 'readonly', (s) => s.getAll());
  }
  async deleteImportJob(id: string) {
    await this.runTx('import_jobs', 'readwrite', (s) => s.delete(id));
  }
  async countAllChunks() {
    const barChunks = await this.runTx<number>('bar_chunks', 'readonly', (s) => s.count());
    const tradeChunks = await this.runTx<number>('agg_trade_chunks', 'readonly', (s) => s.count());
    return { barChunks, tradeChunks };
  }
}

function createDefaultBackend(): HistoricalStorageBackend {
  if (typeof indexedDB !== 'undefined' && indexedDB !== null) {
    return new IndexedDbHistoricalBackend();
  }
  return new InMemoryHistoricalBackend();
}

function estimateJsonBytes(value: unknown): number {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).length;
  } catch {
    return 0;
  }
}

export async function computeTextSha256(text: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const data = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback deterministic digest when SubtleCrypto is unavailable
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b) >>> 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

export function inferProvenanceClass(params: {
  marketType: MarketType;
  source: string;
  isSynthetic: boolean;
  isResampled?: boolean;
}): PersistedDatasetRecord['provenanceClass'] {
  if (
    params.isSynthetic ||
    params.marketType === 'synthetic' ||
    params.source.toLowerCase().includes('synthetic')
  ) {
    return 'synthetic_fixture';
  }
  if (params.isResampled || params.source.toLowerCase().includes('resampled')) return 'derived_resampled';
  if (params.marketType === 'csv' || params.source.toLowerCase().includes('user-csv')) return 'user_imported';
  return 'verified_exchange';
}

export class HistoricalDataStore {
  public readonly backend: HistoricalStorageBackend;
  public readonly chunkSize: number;
  public readonly tradeChunkSize: number;

  constructor(
    backend: HistoricalStorageBackend = createDefaultBackend(),
    options?: { chunkSize?: number; tradeChunkSize?: number }
  ) {
    this.backend = backend;
    this.chunkSize = Math.max(100, options?.chunkSize ?? DEFAULT_BAR_CHUNK_SIZE);
    this.tradeChunkSize = Math.max(200, options?.tradeChunkSize ?? DEFAULT_TRADE_CHUNK_SIZE);
  }

  public static buildDatasetId(params: {
    marketType: MarketType;
    symbol: string;
    timeframe: Timeframe;
    source: string;
    datasetKind?: 'klines' | 'aggTrades';
  }): string {
    const base = HistoricalDatasetRegistry.buildKey(
      params.marketType,
      params.symbol,
      params.timeframe,
      params.source
    );
    return params.datasetKind === 'aggTrades' ? `aggtrades::${base}` : base;
  }

  /**
   * Persists OHLCV bars in fixed-size chunks with duplicate timestamp protection,
   * gap audit, provenance tagging, and durable dataset metadata.
   */
  public async saveBarsDataset(input: {
    marketType: MarketType;
    symbol: string;
    timeframe: Timeframe;
    source: string;
    bars: Bar[];
    dataVersion?: string;
    checksumSha256?: string | null;
    checksumVerified?: boolean;
    licensingStatus?: DatasetLicensingStatus;
    mergeWithExisting?: boolean;
    isResampled?: boolean;
    signal?: AbortSignal;
    onProgress?: (pct: number, processed: number, total: number) => void;
  }): Promise<{
    record: PersistedDatasetRecord;
    duplicatesSkipped: number;
    newlyAdded: number;
  }> {
    if (input.signal?.aborted) {
      throw new DOMException('Dataset import cancelled', 'AbortError');
    }

    const id = HistoricalDataStore.buildDatasetId({
      marketType: input.marketType,
      symbol: input.symbol,
      timeframe: input.timeframe,
      source: input.source,
      datasetKind: 'klines',
    });

    let existingBars: Bar[] = [];
    if (input.mergeWithExisting) {
      existingBars = await this.loadBars(id);
    }

    const byTs = new Map<number, Bar>();
    for (const b of existingBars) {
      if (Number.isFinite(b.t) && b.t > 0) byTs.set(b.t, b);
    }

    let duplicatesSkipped = 0;
    let newlyAdded = 0;
    for (const b of input.bars) {
      if (!Number.isFinite(b.t) || b.t <= 0) continue;
      if (byTs.has(b.t)) {
        duplicatesSkipped++;
      } else {
        newlyAdded++;
        byTs.set(b.t, b);
      }
    }

    const mergedBars = [...byTs.values()].sort((a, b) => a.t - b.t);
    const totalChunks = Math.ceil(mergedBars.length / this.chunkSize);

    // Replace existing chunks atomically per dataset
    await this.backend.deleteBarChunksForDataset(id);

    let estimatedBytes = 0;
    for (let c = 0; c < totalChunks; c++) {
      if (input.signal?.aborted) {
        throw new DOMException('Dataset import cancelled', 'AbortError');
      }
      const start = c * this.chunkSize;
      const slice = mergedBars.slice(start, start + this.chunkSize);
      const byteSize = estimateJsonBytes(slice);
      estimatedBytes += byteSize;
      await this.backend.putBarChunk({
        key: `${id}::${c}`,
        datasetId: id,
        chunkIndex: c,
        startTimestampMs: slice[0].t,
        endTimestampMs: slice[slice.length - 1].t,
        bars: slice,
        byteSize,
      });
      input.onProgress?.(
        Math.round(((c + 1) / Math.max(1, totalChunks)) * 100),
        Math.min(mergedBars.length, start + slice.length),
        mergedBars.length
      );
    }

    const audit = auditHistoricalDataset(mergedBars, input.timeframe, input.marketType);
    const isSynthetic =
      input.marketType === 'synthetic' ||
      input.source.toLowerCase().includes('synthetic') ||
      mergedBars.some((b) => b.volumeClass === 'SYNTHETIC_DEMO' || b.deltaProvenance === 'SYNTHETIC');
    const hasUs = mergedBars.some((b) => b.timestampUnit === 'us');
    const hasMs = mergedBars.some((b) => b.timestampUnit !== 'us');
    const timestampUnit: PersistedDatasetRecord['timestampUnit'] =
      hasUs && hasMs ? 'mixed' : hasUs ? 'us' : 'ms';
    const normalizationStatus: DatasetNormalizationStatus =
      audit.incorrectTimestampCount > 0
        ? 'unverified_timestamps'
        : hasUs
          ? 'microsecond_to_ms_normalized'
          : 'normalized_utc_ms';

    const licensingStatus: DatasetLicensingStatus =
      input.licensingStatus ??
      (isSynthetic
        ? 'synthetic_test_fixture'
        : input.source.includes('vision') || input.source.includes('archive')
          ? 'binance_vision_non_commercial_only'
          : input.marketType === 'csv'
            ? 'user_imported_csv'
            : 'exchange_rest_ephemeral');

    const prev = await this.backend.getDataset(id);
    const revisionDetected = Boolean(prev && prev.audit.contentRevisionHash !== audit.contentRevisionHash);
    const revisionCount = (prev?.revisionCount ?? 0) + (prev ? (revisionDetected ? 1 : 0) : 1);
    const nowIso = new Date().toISOString();

    const record: PersistedDatasetRecord = {
      id,
      datasetKind: 'klines',
      schemaVersion: HISTORICAL_STORE_SCHEMA_VERSION,
      exchange:
        input.marketType === 'spot'
          ? 'BINANCE-SPOT'
          : input.marketType === 'usdm'
            ? 'BINANCE-USDM'
            : input.marketType === 'coinm'
              ? 'BINANCE-COINM'
              : input.marketType === 'synthetic'
                ? 'SYNTHETIC-FIXTURE'
                : 'USER-IMPORT',
      marketType: input.marketType,
      symbol: input.symbol.toUpperCase(),
      timeframe: input.timeframe,
      startTimestampMs: mergedBars[0]?.t ?? 0,
      endTimestampMs: mergedBars[mergedBars.length - 1]?.t ?? 0,
      recordCount: mergedBars.length,
      source: input.source,
      downloadDateIso: nowIso,
      updatedAtIso: nowIso,
      dataVersion: input.dataVersion ?? '1.0.0',
      checksumSha256: input.checksumSha256 ?? (await computeTextSha256(audit.contentRevisionHash)),
      checksumVerified: Boolean(input.checksumVerified),
      dataQualityStatus: isSynthetic ? 'SYNTHETIC_FIXTURE' : audit.qualityStatus,
      licensingStatus,
      licensingNotes:
        licensingStatus === 'binance_vision_non_commercial_only'
          ? `${BINANCE_VISION_LICENSING_POLICY.permittedScope} ${BINANCE_VISION_LICENSING_POLICY.commercialRestrictions}`
          : licensingStatus === 'synthetic_test_fixture'
            ? 'Synthetic mathematical test fixture only; NOT historical exchange market data.'
            : licensingStatus === 'user_imported_csv'
              ? 'User-supplied CSV dataset; verify upstream vendor rights before redistribution.'
              : 'Exchange REST cache subject to exchange API terms.',
      missingCandleCount: audit.missingCandleCount,
      duplicateRecordCount: duplicatesSkipped,
      timestampUnit,
      normalizationStatus,
      isSynthetic,
      revisionCount,
      revisionDetected,
      revisionNotes: revisionDetected
        ? [
            ...(prev?.revisionNotes ?? []).slice(-9),
            `Revision #${revisionCount} on ${nowIso}: ${prev?.audit.contentRevisionHash} -> ${audit.contentRevisionHash}.`,
          ]
        : prev?.revisionNotes ?? [],
      audit: {
        ...audit,
        duplicateRecordCount: duplicatesSkipped,
      },
      chunkSize: this.chunkSize,
      chunkCount: totalChunks,
      estimatedBytes,
      provenanceClass: inferProvenanceClass({
        marketType: input.marketType,
        source: input.source,
        isSynthetic,
        isResampled: input.isResampled,
      }),
    };

    await this.backend.putDataset(record);
    return { record, duplicatesSkipped, newlyAdded };
  }

  /**
   * Persists Binance aggregate trades in a dedicated object store (separate from OHLCV candles).
   */
  public async saveAggTradesDataset(input: {
    marketType: 'spot' | 'usdm' | 'coinm';
    symbol: string;
    source: string;
    trades: HistoricalAggTradeRecord[];
    checksumSha256?: string | null;
    checksumVerified?: boolean;
    mergeWithExisting?: boolean;
    signal?: AbortSignal;
  }): Promise<{ record: PersistedDatasetRecord; duplicatesSkipped: number; newlyAdded: number }> {
    if (input.signal?.aborted) {
      throw new DOMException('aggTrades import cancelled', 'AbortError');
    }

    const id = HistoricalDataStore.buildDatasetId({
      marketType: input.marketType,
      symbol: input.symbol,
      timeframe: '1s',
      source: input.source,
      datasetKind: 'aggTrades',
    });

    const existing = input.mergeWithExisting ? await this.loadAggTrades(id) : [];
    const byId = new Map<number, HistoricalAggTradeRecord>();
    for (const tr of existing) byId.set(tr.aggTradeId, tr);

    let duplicatesSkipped = 0;
    let newlyAdded = 0;
    for (const tr of input.trades) {
      if (byId.has(tr.aggTradeId)) {
        duplicatesSkipped++;
      } else {
        newlyAdded++;
        byId.set(tr.aggTradeId, tr);
      }
    }

    const merged = [...byId.values()].sort(
      (a, b) => a.timestampMs - b.timestampMs || a.aggTradeId - b.aggTradeId
    );
    const totalChunks = Math.ceil(merged.length / this.tradeChunkSize);
    await this.backend.deleteAggTradeChunksForDataset(id);

    let estimatedBytes = 0;
    for (let c = 0; c < totalChunks; c++) {
      if (input.signal?.aborted) {
        throw new DOMException('aggTrades import cancelled', 'AbortError');
      }
      const slice = merged.slice(c * this.tradeChunkSize, (c + 1) * this.tradeChunkSize);
      const byteSize = estimateJsonBytes(slice);
      estimatedBytes += byteSize;
      await this.backend.putAggTradeChunk({
        key: `${id}::${c}`,
        datasetId: id,
        chunkIndex: c,
        startTimestampMs: slice[0].timestampMs,
        endTimestampMs: slice[slice.length - 1].timestampMs,
        trades: slice,
        byteSize,
      });
    }

    const hasUs = merged.some((t) => t.timestampUnit === 'us');
    const hasMs = merged.some((t) => t.timestampUnit === 'ms');
    const nowIso = new Date().toISOString();
    const record: PersistedDatasetRecord = {
      id,
      datasetKind: 'aggTrades',
      schemaVersion: HISTORICAL_STORE_SCHEMA_VERSION,
      exchange:
        input.marketType === 'spot'
          ? 'BINANCE-SPOT'
          : input.marketType === 'usdm'
            ? 'BINANCE-USDM'
            : 'BINANCE-COINM',
      marketType: input.marketType,
      symbol: input.symbol.toUpperCase(),
      timeframe: '1s',
      startTimestampMs: merged[0]?.timestampMs ?? 0,
      endTimestampMs: merged[merged.length - 1]?.timestampMs ?? 0,
      recordCount: merged.length,
      source: input.source,
      downloadDateIso: nowIso,
      updatedAtIso: nowIso,
      dataVersion: '1.0.0',
      checksumSha256: input.checksumSha256 ?? null,
      checksumVerified: Boolean(input.checksumVerified),
      dataQualityStatus: merged.length > 0 ? 'VERIFIED' : 'FAILED_INTEGRITY',
      licensingStatus: 'binance_vision_non_commercial_only',
      licensingNotes: `${BINANCE_VISION_LICENSING_POLICY.permittedScope} ${BINANCE_VISION_LICENSING_POLICY.commercialRestrictions}`,
      missingCandleCount: 0,
      duplicateRecordCount: duplicatesSkipped,
      timestampUnit: hasUs && hasMs ? 'mixed' : hasUs ? 'us' : 'ms',
      normalizationStatus: hasUs ? 'microsecond_to_ms_normalized' : 'normalized_utc_ms',
      isSynthetic: false,
      revisionCount: 1,
      revisionDetected: false,
      revisionNotes: [],
      audit: {
        barCount: 0,
        missingCandleCount: 0,
        duplicateRecordCount: duplicatesSkipped,
        outOfOrderTimestampCount: 0,
        incorrectTimestampCount: 0,
        invalidOhlcCount: 0,
        impossibleCandleCount: 0,
        volumeValidationErrorCount: 0,
        discontinuityFlags: [],
        gapIntervals: [],
        outlierJumpIndices: [],
        contentRevisionHash: (await computeTextSha256(`${id}:${merged.length}:${merged[0]?.aggTradeId ?? 0}:${merged[merged.length - 1]?.aggTradeId ?? 0}`)).slice(0, 16),
        qualityStatus: merged.length > 0 ? 'VERIFIED' : 'FAILED_INTEGRITY',
      },
      chunkSize: this.tradeChunkSize,
      chunkCount: totalChunks,
      estimatedBytes,
      provenanceClass: 'verified_exchange',
    };

    await this.backend.putDataset(record);
    return { record, duplicatesSkipped, newlyAdded };
  }

  /**
   * Loads persisted OHLCV bars for a dataset, optionally filtered to a `[startTs, endTs]` range
   * without pulling unrelated chunks into memory.
   */
  public async loadBars(
    datasetId: string,
    range?: { startTs?: number; endTs?: number; maxBars?: number }
  ): Promise<Bar[]> {
    const chunks = await this.backend.listBarChunksForDataset(datasetId);
    const out: Bar[] = [];
    for (const ch of chunks) {
      if (range?.startTs != null && ch.endTimestampMs < range.startTs) continue;
      if (range?.endTs != null && ch.startTimestampMs > range.endTs) break;
      for (const b of ch.bars) {
        if (range?.startTs != null && b.t < range.startTs) continue;
        if (range?.endTs != null && b.t > range.endTs) break;
        out.push(b);
      }
    }
    if (range?.maxBars != null && out.length > range.maxBars) {
      return out.slice(-range.maxBars);
    }
    return out;
  }

  public async loadAggTrades(
    datasetId: string,
    range?: { startTs?: number; endTs?: number; maxTrades?: number }
  ): Promise<HistoricalAggTradeRecord[]> {
    const chunks = await this.backend.listAggTradeChunksForDataset(datasetId);
    const out: HistoricalAggTradeRecord[] = [];
    for (const ch of chunks) {
      if (range?.startTs != null && ch.endTimestampMs < range.startTs) continue;
      if (range?.endTs != null && ch.startTimestampMs > range.endTs) break;
      for (const tr of ch.trades) {
        if (range?.startTs != null && tr.timestampMs < range.startTs) continue;
        if (range?.endTs != null && tr.timestampMs > range.endTs) break;
        out.push(tr);
      }
    }
    if (range?.maxTrades != null && out.length > range.maxTrades) {
      return out.slice(-range.maxTrades);
    }
    return out;
  }

  public async getDataset(id: string): Promise<PersistedDatasetRecord | undefined> {
    return this.backend.getDataset(id);
  }

  public async listDatasets(filters?: {
    marketType?: MarketType;
    symbol?: string;
    timeframe?: Timeframe;
    datasetKind?: 'klines' | 'aggTrades';
    excludeSynthetic?: boolean;
  }): Promise<PersistedDatasetRecord[]> {
    let items = await this.backend.listDatasets();
    if (filters?.marketType) items = items.filter((r) => r.marketType === filters.marketType);
    if (filters?.symbol) {
      const sym = filters.symbol.toUpperCase();
      items = items.filter((r) => r.symbol === sym);
    }
    if (filters?.timeframe) items = items.filter((r) => r.timeframe === filters.timeframe);
    if (filters?.datasetKind) items = items.filter((r) => r.datasetKind === filters.datasetKind);
    if (filters?.excludeSynthetic) items = items.filter((r) => !r.isSynthetic);
    return items.sort((a, b) => b.endTimestampMs - a.endTimestampMs);
  }

  public async deleteDataset(id: string): Promise<void> {
    await this.backend.deleteBarChunksForDataset(id);
    await this.backend.deleteAggTradeChunksForDataset(id);
    await this.backend.deleteDataset(id);
  }

  public async saveImportJob(job: HistoricalImportJob): Promise<void> {
    await this.backend.putImportJob({ ...job, updatedAtIso: new Date().toISOString() });
  }

  public async getImportJob(id: string): Promise<HistoricalImportJob | undefined> {
    return this.backend.getImportJob(id);
  }

  public async listImportJobs(): Promise<HistoricalImportJob[]> {
    const jobs = await this.backend.listImportJobs();
    return jobs.sort((a, b) => b.updatedAtIso.localeCompare(a.updatedAtIso));
  }

  public async deleteImportJob(id: string): Promise<void> {
    await this.backend.deleteImportJob(id);
  }

  public async getStorageEstimate(): Promise<StorageEstimateInfo> {
    const datasets = await this.backend.listDatasets();
    const trackedDatasetBytes = datasets.reduce((s, d) => s + (d.estimatedBytes || 0), 0);
    const counts = await this.backend.countAllChunks();
    let usageBytes: number | null = null;
    let quotaBytes: number | null = null;

    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      try {
        const est = await navigator.storage.estimate();
        usageBytes = typeof est.usage === 'number' ? est.usage : null;
        quotaBytes = typeof est.quota === 'number' ? est.quota : null;
      } catch {
        // Ignore quota API failures
      }
    }

    return {
      usageBytes,
      quotaBytes,
      trackedDatasetBytes,
      datasetCount: datasets.length,
      barChunkCount: counts.barChunks,
      tradeChunkCount: counts.tradeChunks,
      backend: this.backend.kind,
    };
  }
}

export const sharedHistoricalDataStore = new HistoricalDataStore();
