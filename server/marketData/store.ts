import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { auditSessionAwareGaps } from './sessions.ts';
import type {
  BackendTimeframe,
  CanonicalInstrument,
  CorporateActionRecord,
  IngestionCheckpoint,
  IngestionQualityReport,
  InternalProviderId,
  MultiAssetClass,
  NormalizedBar,
  StoredSeriesChunk,
} from './types.ts';

/**
 * Swappable backend interface so local persistent chunked files can later be
 * swapped cleanly for Cloud SQL/PostgreSQL, Cloudflare R2/S3, or Enterprise Firestore.
 */
export interface SharedMarketDataBackend {
  readonly backendKind: 'filesystem_chunked' | 'memory';
  loadCatalog(): Promise<CanonicalInstrument[]>;
  saveCatalog(instruments: CanonicalInstrument[]): Promise<void>;
  loadCheckpoints(): Promise<IngestionCheckpoint[]>;
  saveCheckpoints(checkpoints: IngestionCheckpoint[]): Promise<void>;
  loadCorporateActions(canonicalId: string): Promise<CorporateActionRecord[]>;
  saveCorporateActions(canonicalId: string, actions: CorporateActionRecord[]): Promise<void>;
  listChunkKeys(canonicalId: string, timeframe: BackendTimeframe, providerId: InternalProviderId): Promise<string[]>;
  loadChunk(
    canonicalId: string,
    timeframe: BackendTimeframe,
    providerId: InternalProviderId,
    partitionKey: string
  ): Promise<StoredSeriesChunk | null>;
  saveChunk(chunk: StoredSeriesChunk): Promise<void>;
  deleteChunk?(
    canonicalId: string,
    timeframe: BackendTimeframe,
    providerId: InternalProviderId,
    partitionKey: string
  ): Promise<void>;
  getStorageStats(): Promise<{ backendKind: string; totalBytes: number; chunkFiles: number; rootPath: string | null }>;
}

function safeSegment(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, '_');
}

function computeBarsChecksum(bars: NormalizedBar[]): string {
  const hash = crypto.createHash('sha256');
  for (const b of bars) {
    hash.update(`${b.t},${b.o},${b.h},${b.l},${b.c},${b.v},${b.providerId}\n`);
  }
  return hash.digest('hex');
}

export function partitionKeyForTimestamp(timestampMs: number, timeframe: BackendTimeframe): string {
  const d = new Date(timestampMs);
  const year = d.getUTCFullYear();
  if (timeframe === '1d' || timeframe === '1w' || timeframe === '1mo') {
    return `${year}`;
  }
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

export function normalizeAndDeduplicateBars(bars: NormalizedBar[]): {
  bars: NormalizedBar[];
  duplicateCount: number;
  invalidOhlcCount: number;
} {
  const byTs = new Map<number, NormalizedBar>();
  let duplicateCount = 0;
  let invalidOhlcCount = 0;

  for (const bar of bars) {
    if (
      !Number.isFinite(bar.t) ||
      !Number.isFinite(bar.o) ||
      !Number.isFinite(bar.h) ||
      !Number.isFinite(bar.l) ||
      !Number.isFinite(bar.c) ||
      bar.o <= 0 ||
      bar.h <= 0 ||
      bar.l <= 0 ||
      bar.c <= 0
    ) {
      invalidOhlcCount++;
      continue;
    }
    const fixedHigh = Math.max(bar.h, bar.o, bar.c);
    const fixedLow = Math.min(bar.l, bar.o, bar.c);
    const normalized: NormalizedBar = {
      ...bar,
      h: fixedHigh,
      l: fixedLow,
      v: Number.isFinite(bar.v) && bar.v >= 0 ? bar.v : 0,
    };
    if (byTs.has(bar.t)) {
      duplicateCount++;
    }
    byTs.set(bar.t, normalized);
  }

  const sorted = Array.from(byTs.values()).sort((a, b) => a.t - b.t);
  return { bars: sorted, duplicateCount, invalidOhlcCount };
}

function atomicWriteJson(filePath: string, data: unknown): void {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(data), 'utf8');
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }
}

function safeReadJson<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const raw = fs.readFileSync(filePath, 'utf8');
    return JSON.parse(raw) as T;
  } catch (err) {
    try {
      if (fs.existsSync(filePath)) {
        const corruptBackup = `${filePath}.corrupt.${Date.now()}`;
        fs.renameSync(filePath, corruptBackup);
        console.warn(`[marketDataStore] Quarantined corrupt JSON file to ${corruptBackup}:`, err instanceof Error ? err.message : err);
      }
    } catch {
      // best effort quarantine
    }
    return null;
  }
}

export class FileSystemMarketDataBackend implements SharedMarketDataBackend {
  readonly backendKind = 'filesystem_chunked' as const;
  private readonly rootDir: string;

  constructor(rootDir?: string) {
    this.rootDir = path.resolve(rootDir || process.env.MEVO_DATA_DIR || path.join(process.cwd(), '.mevo-data'));
    fs.mkdirSync(this.rootDir, { recursive: true });
  }

  private resolveSafe(...parts: string[]): string {
    const joined = path.resolve(this.rootDir, ...parts.map(safeSegment));
    if (!joined.startsWith(this.rootDir + path.sep) && joined !== this.rootDir) {
      throw new Error('Blocked path traversal in market data store');
    }
    return joined;
  }

  async loadCatalog(): Promise<CanonicalInstrument[]> {
    return safeReadJson<CanonicalInstrument[]>(this.resolveSafe('catalog.json')) || [];
  }

  async saveCatalog(instruments: CanonicalInstrument[]): Promise<void> {
    atomicWriteJson(this.resolveSafe('catalog.json'), instruments);
  }

  async loadCheckpoints(): Promise<IngestionCheckpoint[]> {
    return safeReadJson<IngestionCheckpoint[]>(this.resolveSafe('checkpoints.json')) || [];
  }

  async saveCheckpoints(checkpoints: IngestionCheckpoint[]): Promise<void> {
    atomicWriteJson(this.resolveSafe('checkpoints.json'), checkpoints);
  }

  async loadCorporateActions(canonicalId: string): Promise<CorporateActionRecord[]> {
    return safeReadJson<CorporateActionRecord[]>(this.resolveSafe('corp_actions', `${canonicalId}.json`)) || [];
  }

  async saveCorporateActions(canonicalId: string, actions: CorporateActionRecord[]): Promise<void> {
    atomicWriteJson(this.resolveSafe('corp_actions', `${canonicalId}.json`), actions);
  }

  private seriesDir(canonicalId: string, timeframe: BackendTimeframe, providerId: InternalProviderId): string {
    return this.resolveSafe('series', canonicalId, timeframe, providerId);
  }

  async listChunkKeys(
    canonicalId: string,
    timeframe: BackendTimeframe,
    providerId: InternalProviderId
  ): Promise<string[]> {
    const dir = this.seriesDir(canonicalId, timeframe, providerId);
    if (!fs.existsSync(dir)) return [];
    return fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.slice(0, -5))
      .sort();
  }

  async loadChunk(
    canonicalId: string,
    timeframe: BackendTimeframe,
    providerId: InternalProviderId,
    partitionKey: string
  ): Promise<StoredSeriesChunk | null> {
    const dir = this.seriesDir(canonicalId, timeframe, providerId);
    const filePath = path.join(dir, `${safeSegment(partitionKey)}.json`);
    if (!filePath.startsWith(this.rootDir + path.sep)) {
      throw new Error('Blocked path traversal in chunk read');
    }
    return safeReadJson<StoredSeriesChunk>(filePath);
  }

  async saveChunk(chunk: StoredSeriesChunk): Promise<void> {
    const dir = this.seriesDir(chunk.canonicalId, chunk.timeframe, chunk.providerId);
    const filePath = path.join(dir, `${safeSegment(chunk.partitionKey)}.json`);
    if (!filePath.startsWith(this.rootDir + path.sep)) {
      throw new Error('Blocked path traversal in chunk write');
    }
    atomicWriteJson(filePath, chunk);
  }

  async deleteChunk(
    canonicalId: string,
    timeframe: BackendTimeframe,
    providerId: InternalProviderId,
    partitionKey: string
  ): Promise<void> {
    const dir = this.seriesDir(canonicalId, timeframe, providerId);
    const filePath = path.join(dir, `${safeSegment(partitionKey)}.json`);
    if (!filePath.startsWith(this.rootDir + path.sep)) {
      throw new Error('Blocked path traversal in chunk delete');
    }
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  }

  async getStorageStats(): Promise<{
    backendKind: string;
    totalBytes: number;
    chunkFiles: number;
    rootPath: string | null;
  }> {
    let totalBytes = 0;
    let chunkFiles = 0;
    const walk = (dir: string) => {
      if (!fs.existsSync(dir)) return;
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          walk(full);
        } else if (entry.isFile()) {
          try {
            totalBytes += fs.statSync(full).size;
            if (entry.name.endsWith('.json') && full.includes(`${path.sep}series${path.sep}`)) {
              chunkFiles++;
            }
          } catch {
            // ignore transient files
          }
        }
      }
    };
    walk(this.rootDir);
    return {
      backendKind: this.backendKind,
      totalBytes,
      chunkFiles,
      rootPath: this.rootDir,
    };
  }
}

export class InMemoryMarketDataBackend implements SharedMarketDataBackend {
  readonly backendKind = 'memory' as const;
  private catalog: CanonicalInstrument[] = [];
  private checkpoints: IngestionCheckpoint[] = [];
  private corpActions = new Map<string, CorporateActionRecord[]>();
  private chunks = new Map<string, StoredSeriesChunk>();

  private keyOf(
    canonicalId: string,
    timeframe: BackendTimeframe,
    providerId: InternalProviderId,
    partitionKey: string
  ): string {
    return `${canonicalId}|${timeframe}|${providerId}|${partitionKey}`;
  }

  async loadCatalog(): Promise<CanonicalInstrument[]> {
    return this.catalog.map((c) => ({ ...c }));
  }

  async saveCatalog(instruments: CanonicalInstrument[]): Promise<void> {
    this.catalog = instruments.map((c) => ({ ...c }));
  }

  async loadCheckpoints(): Promise<IngestionCheckpoint[]> {
    return this.checkpoints.map((c) => ({ ...c }));
  }

  async saveCheckpoints(checkpoints: IngestionCheckpoint[]): Promise<void> {
    this.checkpoints = checkpoints.map((c) => ({ ...c }));
  }

  async loadCorporateActions(canonicalId: string): Promise<CorporateActionRecord[]> {
    return (this.corpActions.get(canonicalId) || []).map((a) => ({ ...a }));
  }

  async saveCorporateActions(canonicalId: string, actions: CorporateActionRecord[]): Promise<void> {
    this.corpActions.set(
      canonicalId,
      actions.map((a) => ({ ...a }))
    );
  }

  async listChunkKeys(
    canonicalId: string,
    timeframe: BackendTimeframe,
    providerId: InternalProviderId
  ): Promise<string[]> {
    const prefix = `${canonicalId}|${timeframe}|${providerId}|`;
    const keys: string[] = [];
    for (const k of this.chunks.keys()) {
      if (k.startsWith(prefix)) keys.push(k.slice(prefix.length));
    }
    return keys.sort();
  }

  async loadChunk(
    canonicalId: string,
    timeframe: BackendTimeframe,
    providerId: InternalProviderId,
    partitionKey: string
  ): Promise<StoredSeriesChunk | null> {
    return this.chunks.get(this.keyOf(canonicalId, timeframe, providerId, partitionKey)) || null;
  }

  async saveChunk(chunk: StoredSeriesChunk): Promise<void> {
    this.chunks.set(this.keyOf(chunk.canonicalId, chunk.timeframe, chunk.providerId, chunk.partitionKey), chunk);
  }

  async deleteChunk(
    canonicalId: string,
    timeframe: BackendTimeframe,
    providerId: InternalProviderId,
    partitionKey: string
  ): Promise<void> {
    this.chunks.delete(this.keyOf(canonicalId, timeframe, providerId, partitionKey));
  }

  async getStorageStats(): Promise<{
    backendKind: string;
    totalBytes: number;
    chunkFiles: number;
    rootPath: string | null;
  }> {
    let totalBytes = 0;
    for (const chunk of this.chunks.values()) {
      totalBytes += JSON.stringify(chunk).length;
    }
    return {
      backendKind: this.backendKind,
      totalBytes,
      chunkFiles: this.chunks.size,
      rootPath: null,
    };
  }
}

export class SharedMarketDataStore {
  private readonly backend: SharedMarketDataBackend;
  private catalogMap = new Map<string, CanonicalInstrument>();
  private checkpointMap = new Map<string, IngestionCheckpoint>();
  private readonly chunkCache = new Map<string, StoredSeriesChunk>();
  private readonly writeLocks = new Map<string, Promise<unknown>>();
  private readonly maxCachedChunks = 128;
  private initialized = false;

  constructor(backend?: SharedMarketDataBackend) {
    this.backend = backend || new FileSystemMarketDataBackend();
  }

  /** Serializes concurrent mutations sharing the same logical lock key. */
  private withWriteLock<T>(lockKey: string, task: () => Promise<T>): Promise<T> {
    const previous = this.writeLocks.get(lockKey) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(task);
    const tracked = next.finally(() => {
      if (this.writeLocks.get(lockKey) === tracked) {
        this.writeLocks.delete(lockKey);
      }
    });
    this.writeLocks.set(lockKey, tracked);
    return next;
  }

  getBackendKind(): string {
    return this.backend.backendKind;
  }

  async init(seedInstruments: CanonicalInstrument[] = []): Promise<void> {
    if (this.initialized) return;
    const savedCatalog = await this.backend.loadCatalog();
    for (const inst of savedCatalog) {
      this.catalogMap.set(inst.canonicalId, inst);
    }
    let dirtyCatalog = false;
    for (const seed of seedInstruments) {
      const existing = this.catalogMap.get(seed.canonicalId);
      if (!existing) {
        this.catalogMap.set(seed.canonicalId, { ...seed });
        dirtyCatalog = true;
      } else {
        // Merge static catalogue metadata updates without overwriting acquired coverage counts
        this.catalogMap.set(seed.canonicalId, {
          ...seed,
          storedBarCount: existing.storedBarCount,
          earliestBarTimestampMs: existing.earliestBarTimestampMs,
          latestBarTimestampMs: existing.latestBarTimestampMs,
          lastDataTimestampMs: existing.lastDataTimestampMs,
          lastUpdatedAtMs: existing.lastUpdatedAtMs,
          freshnessLabel:
            existing.storedBarCount > 0 ? existing.freshnessLabel : seed.freshnessLabel,
        });
      }
    }
    if (dirtyCatalog) {
      await this.backend.saveCatalog(Array.from(this.catalogMap.values()));
    }

    const savedCheckpoints = await this.backend.loadCheckpoints();
    for (const cp of savedCheckpoints) {
      this.checkpointMap.set(cp.key, cp);
    }
    this.initialized = true;
  }

  private cacheKey(
    canonicalId: string,
    timeframe: BackendTimeframe,
    providerId: InternalProviderId,
    partitionKey: string
  ): string {
    return `${canonicalId}|${timeframe}|${providerId}|${partitionKey}`;
  }

  private setCachedChunk(key: string, chunk: StoredSeriesChunk): void {
    if (this.chunkCache.has(key)) this.chunkCache.delete(key);
    this.chunkCache.set(key, chunk);
    while (this.chunkCache.size > this.maxCachedChunks) {
      const oldest = this.chunkCache.keys().next().value;
      if (oldest) this.chunkCache.delete(oldest);
      else break;
    }
  }

  async getCachedChunk(
    canonicalId: string,
    timeframe: BackendTimeframe,
    providerId: InternalProviderId,
    partitionKey: string
  ): Promise<StoredSeriesChunk | null> {
    const key = this.cacheKey(canonicalId, timeframe, providerId, partitionKey);
    const cached = this.chunkCache.get(key);
    if (cached) {
      this.chunkCache.delete(key);
      this.chunkCache.set(key, cached);
      return cached;
    }
    const loaded = await this.backend.loadChunk(canonicalId, timeframe, providerId, partitionKey);
    if (loaded) this.setCachedChunk(key, loaded);
    return loaded;
  }

  listInstruments(filter?: {
    assetClass?: MultiAssetClass;
    exchange?: string;
    currency?: string;
    query?: string;
    activeOnly?: boolean;
  }): CanonicalInstrument[] {
    const q = (filter?.query || '').trim().toUpperCase();
    const out: CanonicalInstrument[] = [];
    for (const inst of this.catalogMap.values()) {
      if (filter?.activeOnly !== false && !inst.active) continue;
      if (filter?.assetClass && inst.assetClass !== filter.assetClass) continue;
      if (filter?.exchange && inst.exchange.toUpperCase() !== filter.exchange.toUpperCase()) continue;
      if (filter?.currency && inst.currency.toUpperCase() !== filter.currency.toUpperCase()) continue;
      if (q) {
        const hay = `${inst.canonicalId} ${inst.symbol} ${inst.pairCode} ${inst.name} ${inst.exchangeLabel} ${inst.currency} ${inst.tags.join(' ')}`.toUpperCase();
        if (!hay.includes(q)) continue;
      }
      out.push(inst);
    }
    return out.sort((a, b) => a.ingestionPriority - b.ingestionPriority || a.symbol.localeCompare(b.symbol));
  }

  getInstrument(canonicalId: string): CanonicalInstrument | undefined {
    return this.catalogMap.get(canonicalId);
  }

  findInstrumentBySymbol(symbol: string, preferredAssetClass?: MultiAssetClass): CanonicalInstrument | undefined {
    const norm = symbol.trim().toUpperCase().replace(/\s+/g, '');
    if (this.catalogMap.has(norm)) return this.catalogMap.get(norm);
    const compact = norm.replace(/[-/_]/g, '');
    const candidates: CanonicalInstrument[] = [];
    for (const inst of this.catalogMap.values()) {
      if (
        inst.canonicalId.toUpperCase() === norm ||
        inst.symbol.toUpperCase() === norm ||
        inst.pairCode.toUpperCase() === compact
      ) {
        candidates.push(inst);
      }
    }
    if (!candidates.length) return undefined;
    if (preferredAssetClass) {
      const exactClass = candidates.find((c) => c.assetClass === preferredAssetClass);
      if (exactClass) return exactClass;
    }
    return candidates.sort((a, b) => a.ingestionPriority - b.ingestionPriority)[0];
  }

  async upsertInstrument(instrument: CanonicalInstrument): Promise<void> {
    return this.withWriteLock('__catalog__', async () => {
      this.catalogMap.set(instrument.canonicalId, { ...instrument });
      await this.backend.saveCatalog(Array.from(this.catalogMap.values()));
    });
  }

  async upsertBars(params: {
    canonicalId: string;
    timeframe: BackendTimeframe;
    providerId: InternalProviderId;
    bars: NormalizedBar[];
    freshnessLabel?: CanonicalInstrument['freshnessLabel'];
  }): Promise<IngestionQualityReport> {
    const seriesLockKey = `series:${params.canonicalId}|${params.timeframe}|${params.providerId}`;
    return this.withWriteLock(seriesLockKey, async () => this.upsertBarsUnlocked(params));
  }

  private async upsertBarsUnlocked(params: {
    canonicalId: string;
    timeframe: BackendTimeframe;
    providerId: InternalProviderId;
    bars: NormalizedBar[];
    freshnessLabel?: CanonicalInstrument['freshnessLabel'];
  }): Promise<IngestionQualityReport> {
    const inst = this.catalogMap.get(params.canonicalId);
    const exchange = inst?.exchange || 'FX';
    const assetClass = inst?.assetClass;
    const now = Date.now();

    const cleaned = normalizeAndDeduplicateBars(params.bars);
    const buckets = new Map<string, NormalizedBar[]>();
    for (const bar of cleaned.bars) {
      const pk = partitionKeyForTimestamp(bar.t, params.timeframe);
      const list = buckets.get(pk);
      if (list) list.push(bar);
      else buckets.set(pk, [bar]);
    }

    let dupTotal = cleaned.duplicateCount;
    let invalidTotal = cleaned.invalidOhlcCount;

    for (const [partitionKey, incoming] of buckets.entries()) {
      const existing = await this.getCachedChunk(
        params.canonicalId,
        params.timeframe,
        params.providerId,
        partitionKey
      );
      const merged = normalizeAndDeduplicateBars([
        ...(existing?.bars || []),
        ...incoming,
      ]);
      // Don't double-count overlapping incremental upserts as data corruption duplicates in incoming count
      void merged.duplicateCount;
      invalidTotal += merged.invalidOhlcCount;

      const chunk: StoredSeriesChunk = {
        canonicalId: params.canonicalId,
        timeframe: params.timeframe,
        providerId: params.providerId,
        partitionKey,
        bars: merged.bars,
        updatedAtMs: now,
        checksumSha256: computeBarsChecksum(merged.bars),
      };
      await this.backend.saveChunk(chunk);
      this.setCachedChunk(
        this.cacheKey(params.canonicalId, params.timeframe, params.providerId, partitionKey),
        chunk
      );
    }

    const allBars = await this.queryBars({
      canonicalId: params.canonicalId,
      timeframe: params.timeframe,
      providerId: params.providerId,
      limit: 50_000,
    });
    const gapAudit = auditSessionAwareGaps(
      allBars.map((b) => b.t),
      params.timeframe,
      exchange,
      assetClass
    );
    const earliestMs = allBars.length ? allBars[0].t : null;
    const latestMs = allBars.length ? allBars[allBars.length - 1].t : null;

    if (inst && allBars.length > 0) {
      await this.withWriteLock('__catalog__', async () => {
        const latestInst = this.catalogMap.get(params.canonicalId) || inst;
        this.catalogMap.set(params.canonicalId, {
          ...latestInst,
          storedBarCount: allBars.length,
          earliestBarTimestampMs: earliestMs,
          latestBarTimestampMs: latestMs,
          lastDataTimestampMs: latestMs,
          lastUpdatedAtMs: now,
          freshnessLabel: params.freshnessLabel || latestInst.freshnessLabel,
        });
        await this.backend.saveCatalog(Array.from(this.catalogMap.values()));
      });
    }

    return {
      canonicalId: params.canonicalId,
      timeframe: params.timeframe,
      providerId: params.providerId,
      totalBars: allBars.length,
      earliestMs,
      latestMs,
      duplicateCount: dupTotal,
      invalidOhlcCount: invalidTotal,
      missingSessionBars: gapAudit.missingSessionBars,
      closedSessionBarsSkipped: gapAudit.closedSessionBarsSkipped,
      checksumSha256: computeBarsChecksum(allBars),
      auditedAtMs: now,
    };
  }

  /**
   * Reads bars strictly from a SINGLE providerId to guarantee zero silent cross-provider mixing.
   */
  async queryBars(params: {
    canonicalId: string;
    timeframe: BackendTimeframe;
    providerId: InternalProviderId;
    fromTs?: number;
    toTs?: number;
    limit?: number;
  }): Promise<NormalizedBar[]> {
    const keys = await this.backend.listChunkKeys(params.canonicalId, params.timeframe, params.providerId);
    if (!keys.length) return [];

    // Narrow chunk keys conservatively by year/month when bounds are given
    const fromKey =
      typeof params.fromTs === 'number' && Number.isFinite(params.fromTs)
        ? partitionKeyForTimestamp(params.fromTs, params.timeframe)
        : null;
    const toKey =
      typeof params.toTs === 'number' && Number.isFinite(params.toTs)
        ? partitionKeyForTimestamp(params.toTs, params.timeframe)
        : null;

    const matchingKeys = keys.filter((k) => {
      if (fromKey && k < fromKey) return false;
      if (toKey && k > toKey) return false;
      return true;
    });

    const collected: NormalizedBar[] = [];
    for (const pk of matchingKeys) {
      const chunk = await this.getCachedChunk(params.canonicalId, params.timeframe, params.providerId, pk);
      if (!chunk) continue;
      for (const b of chunk.bars) {
        if (typeof params.fromTs === 'number' && b.t < params.fromTs) continue;
        if (typeof params.toTs === 'number' && b.t > params.toTs) continue;
        collected.push(b);
      }
    }

    collected.sort((a, b) => a.t - b.t);
    const maxLimit = Math.min(Math.max(params.limit ?? 2000, 1), 50_000);
    if (collected.length > maxLimit) {
      return collected.slice(collected.length - maxLimit);
    }
    return collected;
  }

  async getCorporateActions(canonicalId: string): Promise<CorporateActionRecord[]> {
    const list = await this.backend.loadCorporateActions(canonicalId);
    return list.sort((a, b) => a.exDateMs - b.exDateMs);
  }

  async upsertCorporateActions(canonicalId: string, incoming: CorporateActionRecord[]): Promise<CorporateActionRecord[]> {
    const existing = await this.backend.loadCorporateActions(canonicalId);
    const byId = new Map<string, CorporateActionRecord>();
    for (const a of existing) byId.set(a.id, a);
    for (const a of incoming) byId.set(a.id, a);
    const merged = Array.from(byId.values()).sort((a, b) => a.exDateMs - b.exDateMs);
    await this.backend.saveCorporateActions(canonicalId, merged);
    return merged;
  }

  getCheckpoint(
    canonicalId: string,
    timeframe: BackendTimeframe,
    providerId: InternalProviderId
  ): IngestionCheckpoint | undefined {
    return this.checkpointMap.get(`${canonicalId}|${timeframe}|${providerId}`);
  }

  listCheckpoints(): IngestionCheckpoint[] {
    return Array.from(this.checkpointMap.values());
  }

  async saveCheckpoint(checkpoint: IngestionCheckpoint): Promise<void> {
    return this.withWriteLock('__checkpoints__', async () => {
      this.checkpointMap.set(checkpoint.key, { ...checkpoint });
      await this.backend.saveCheckpoints(Array.from(this.checkpointMap.values()));
    });
  }

  /** Safely prunes older series chunks beyond `keepLatestChunks` without affecting newer bars. */
  async pruneOldChunks(
    canonicalId: string,
    timeframe: BackendTimeframe,
    providerId: InternalProviderId,
    keepLatestChunks: number
  ): Promise<number> {
    if (!this.backend.deleteChunk || keepLatestChunks < 1) return 0;
    const lockKey = `series:${canonicalId}|${timeframe}|${providerId}`;
    return this.withWriteLock(lockKey, async () => {
      const keys = await this.backend.listChunkKeys(canonicalId, timeframe, providerId);
      if (keys.length <= keepLatestChunks) return 0;
      const toRemove = keys.slice(0, keys.length - keepLatestChunks);
      for (const pk of toRemove) {
        await this.backend.deleteChunk!(canonicalId, timeframe, providerId, pk);
        this.chunkCache.delete(this.cacheKey(canonicalId, timeframe, providerId, pk));
      }
      return toRemove.length;
    });
  }

  async getStorageStats() {
    return this.backend.getStorageStats();
  }
}
