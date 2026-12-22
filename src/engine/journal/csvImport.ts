// src/engine/journal/csvImport.ts
// MEVO CHARTS — Batch 9: Multi-Format Trade CSV Importer with Duplicate Detection & Validation

import type { MarketType, Timeframe } from '../../types/mevo';
import { createFillLeg, recalculateTradeMetrics } from './calculations';
import {
  JOURNAL_SCHEMA_VERSION,
  type JournalTradeRecord,
  type TradeClassification,
  type TradeDirection,
} from './types';

export interface CsvImportPreview {
  batchId: string;
  detectedFormat: 'mevo_journal' | 'binance_trades' | 'generic_csv' | 'unknown';
  validTrades: JournalTradeRecord[];
  duplicateRows: Array<{ row: number; reason: string }>;
  errorRows: Array<{ row: number; reason: string }>;
}

function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

function parseNumericClean(val?: string): number | undefined {
  if (!val) return undefined;
  const cleaned = val.replace(/[$,\s]/g, '').replace(/[A-Za-z]+$/g, '');
  if (!cleaned) return undefined;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : undefined;
}

function parseTimestampMs(val?: string): number | undefined {
  if (!val) return undefined;
  const trimmed = val.trim();
  const num = Number(trimmed);
  if (Number.isFinite(num) && num > 1_000_000_000) {
    return num < 10_000_000_000 ? num * 1000 : num;
  }
  const isoCandidate = trimmed.includes(' ') && !trimmed.includes('T')
    ? `${trimmed.replace(' ', 'T')}${trimmed.endsWith('Z') ? '' : 'Z'}`
    : trimmed;
  const d = Date.parse(isoCandidate);
  return Number.isFinite(d) ? d : undefined;
}

function fingerprintTrade(t: Pick<JournalTradeRecord, 'symbol' | 'direction' | 'entryTimestampMs' | 'entryPrice' | 'positionSize'>): string {
  return `${t.symbol.toUpperCase()}|${t.direction}|${Math.round(t.entryTimestampMs / 1000)}|${t.entryPrice.toFixed(6)}|${t.positionSize.toFixed(6)}`;
}

/**
 * Parses MEVO Journal CSV, Binance trade history CSV, or generic trade CSV.
 * Performs strict validation and duplicate detection without mutating existing records.
 */
export function parseTradesCsv(
  rawCsv: string,
  existingTrades: JournalTradeRecord[],
  options: {
    defaultClassification?: TradeClassification;
    defaultMarketType?: MarketType;
    defaultExchange?: string;
    defaultTimeframe?: Timeframe;
  } = {}
): CsvImportPreview {
  const batchId = `imp_${Date.now().toString(36)}`;
  if (typeof rawCsv !== 'string' || rawCsv.length > 5 * 1024 * 1024) {
    return {
      batchId,
      detectedFormat: 'unknown',
      validTrades: [],
      duplicateRows: [],
      errorRows: [{ row: 1, reason: 'CSV payload is invalid or exceeds the 5MB import safety limit.' }],
    };
  }

  const lines = rawCsv
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length < 2) {
    return {
      batchId,
      detectedFormat: 'unknown',
      validTrades: [],
      duplicateRows: [],
      errorRows: [{ row: 1, reason: 'CSV must contain a header row and at least one trade row.' }],
    };
  }

  if (lines.length > 10_001) {
    return {
      batchId,
      detectedFormat: 'unknown',
      validTrades: [],
      duplicateRows: [],
      errorRows: [{ row: 1, reason: 'CSV exceeds 10,000 rows per import batch.' }],
    };
  }

  const headers = parseCsvLine(lines[0]).map((h) => h.toLowerCase().trim());
  const colIdx = (...candidates: string[]) => {
    for (const c of candidates) {
      const exactIdx = headers.findIndex((h) => h === c);
      if (exactIdx >= 0) return exactIdx;
    }
    for (const c of candidates) {
      const idx = headers.findIndex((h) => {
        if (c.length <= 2) {
          const escaped = c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).test(h);
        }
        return h.includes(c);
      });
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const hasMevo = colIdx('classification') >= 0 && colIdx('entryprice', 'entry price') >= 0;
  const hasBinance = colIdx('date(utc)') >= 0 && (colIdx('pair') >= 0 || colIdx('symbol') >= 0) && colIdx('side') >= 0;
  const detectedFormat: CsvImportPreview['detectedFormat'] = hasMevo
    ? 'mevo_journal'
    : hasBinance
      ? 'binance_trades'
      : colIdx('symbol', 'pair') >= 0 && colIdx('price', 'entry') >= 0
        ? 'generic_csv'
        : 'unknown';

  if (detectedFormat === 'unknown') {
    return {
      batchId,
      detectedFormat,
      validTrades: [],
      duplicateRows: [],
      errorRows: [
        {
          row: 1,
          reason: `Unrecognized CSV columns (${headers.slice(0, 8).join(', ')}). Expected Symbol/Pair, Side/Direction, Entry Time, Price, Qty.`,
        },
      ],
    };
  }

  const existingExternalIds = new Set(
    existingTrades.map((t) => t.externalTradeId).filter((v): v is string => Boolean(v))
  );
  const existingFingerprints = new Set(existingTrades.map(fingerprintTrade));

  const validTrades: JournalTradeRecord[] = [];
  const duplicateRows: Array<{ row: number; reason: string }> = [];
  const errorRows: Array<{ row: number; reason: string }> = [];

  const idxSymbol = colIdx('symbol', 'pair', 'instrument');
  const idxDir = colIdx('direction', 'side');
  const idxEntryTime = colIdx('entrytimestamp', 'entry time', 'entrytime', 'date(utc)', 'date', 'time');
  const idxEntryPrice = colIdx('entryprice', 'entry price', 'price');
  const idxExitTime = colIdx('exittimestamp', 'exit time', 'exittime', 'close time');
  const idxExitPrice = colIdx('exitprice', 'exit price', 'close price');
  const idxSize = colIdx('positionsize', 'size', 'executed', 'quantity', 'qty');
  const idxSl = colIdx('stoploss', 'stop loss', 'sl');
  const idxTp = colIdx('takeprofit', 'take profit', 'tp');
  const idxFee = colIdx('fee', 'commission');
  const idxFunding = colIdx('funding');
  const idxStrat = colIdx('strategy');
  const idxSetup = colIdx('setup');
  const idxRegime = colIdx('regime');
  const idxTf = colIdx('timeframe', 'tf');
  const idxNotes = colIdx('notes', 'thesis', 'comment');
  const idxClass = colIdx('classification');
  const idxExtId = colIdx('externaltradeid', 'order no', 'trade id', 'id');

  const nowIso = new Date().toISOString();

  for (let i = 1; i < lines.length; i++) {
    const rowNum = i + 1;
    const cols = parseCsvLine(lines[i]);
    const symbol = (cols[idxSymbol] || '').toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (!symbol) {
      errorRows.push({ row: rowNum, reason: 'Missing symbol/pair.' });
      continue;
    }

    const rawSide = (cols[idxDir] || '').toLowerCase();
    const direction: TradeDirection =
      rawSide.includes('sell') || rawSide.includes('short') ? 'short' : 'long';

    const entryTimestampMs = parseTimestampMs(cols[idxEntryTime]);
    if (!entryTimestampMs) {
      errorRows.push({ row: rowNum, reason: `Invalid entry timestamp "${cols[idxEntryTime] || ''}".` });
      continue;
    }

    const entryPrice = parseNumericClean(cols[idxEntryPrice]);
    if (!entryPrice || entryPrice <= 0) {
      errorRows.push({ row: rowNum, reason: `Invalid entry price "${cols[idxEntryPrice] || ''}".` });
      continue;
    }

    const positionSize = parseNumericClean(cols[idxSize]);
    if (!positionSize || positionSize <= 0) {
      errorRows.push({ row: rowNum, reason: `Invalid quantity/size "${cols[idxSize] || ''}".` });
      continue;
    }

    const exitTimestampMs = idxExitTime >= 0 ? parseTimestampMs(cols[idxExitTime]) : undefined;
    const parsedExitPrice = idxExitPrice >= 0 ? parseNumericClean(cols[idxExitPrice]) : undefined;
    const exitPrice = parsedExitPrice != null && parsedExitPrice > 0 ? parsedExitPrice : undefined;
    const fees = (idxFee >= 0 ? parseNumericClean(cols[idxFee]) : 0) || 0;
    const fundingCost = (idxFunding >= 0 ? parseNumericClean(cols[idxFunding]) : 0) || 0;
    const parsedSl = idxSl >= 0 ? parseNumericClean(cols[idxSl]) : undefined;
    const stopLoss = parsedSl != null && parsedSl > 0 ? parsedSl : undefined;
    const parsedTp = idxTp >= 0 ? parseNumericClean(cols[idxTp]) : undefined;
    const takeProfit = parsedTp != null && parsedTp > 0 ? parsedTp : undefined;
    const externalTradeId = idxExtId >= 0 ? cols[idxExtId] || undefined : undefined;

    const fp = fingerprintTrade({ symbol, direction, entryTimestampMs, entryPrice, positionSize });
    if (externalTradeId && existingExternalIds.has(externalTradeId)) {
      duplicateRows.push({ row: rowNum, reason: `Duplicate external ID ${externalTradeId}` });
      continue;
    }
    if (existingFingerprints.has(fp)) {
      duplicateRows.push({ row: rowNum, reason: `Duplicate trade (${symbol} ${direction} @ ${entryPrice})` });
      continue;
    }

    let classification: TradeClassification = options.defaultClassification || 'actual_imported';
    if (idxClass >= 0 && cols[idxClass]) {
      const c = cols[idxClass].toLowerCase();
      if (c.includes('replay') || c.includes('hypo')) classification = 'hypothetical_replay';
      else if (c.includes('manual')) classification = 'manual_historical';
      else if (c.includes('obs')) classification = 'research_observation';
      else classification = 'actual_imported';
    }

    const fills = [
      createFillLeg({
        side: 'entry',
        timestampMs: entryTimestampMs,
        price: entryPrice,
        quantity: positionSize,
        fee: fees,
        funding: fundingCost,
      }),
    ];
    if (exitPrice && exitPrice > 0) {
      fills.push(
        createFillLeg({
          side: 'exit',
          timestampMs: exitTimestampMs || entryTimestampMs,
          price: exitPrice,
          quantity: positionSize,
          fee: 0,
        })
      );
    }

    const rawRecord: JournalTradeRecord = {
      id: `trd_${Date.now().toString(36)}_${i}_${Math.random().toString(36).slice(2, 6)}`,
      schemaVersion: JOURNAL_SCHEMA_VERSION,
      classification,
      status: exitPrice && exitPrice > 0 ? 'closed' : 'open',
      outcome: 'open',
      symbol,
      exchange: options.defaultExchange || (detectedFormat === 'binance_trades' ? 'Binance' : 'Imported CSV'),
      marketType: options.defaultMarketType || 'spot',
      direction,
      timeframe: ((idxTf >= 0 ? cols[idxTf] : '') || options.defaultTimeframe || '1h') as Timeframe,
      entryTimestampMs,
      entryPrice,
      exitTimestampMs,
      exitPrice,
      positionSize,
      remainingSize: exitPrice && exitPrice > 0 ? 0 : positionSize,
      stopLoss,
      takeProfit,
      fees,
      fundingCost,
      grossPnl: 0,
      realizedPnl: 0,
      strategyName: (idxStrat >= 0 ? cols[idxStrat] : '') || 'Imported',
      setupCategory: (idxSetup >= 0 ? cols[idxSetup] : '') || 'CSV Import',
      marketRegime: (idxRegime >= 0 ? cols[idxRegime] : '') || 'Unspecified',
      tags: ['csv-import', detectedFormat],
      externalTradeId,
      importBatchId: batchId,
      fills,
      annotations: {
        preTradeThesis: (idxNotes >= 0 ? cols[idxNotes] : '') || '',
        entryReasoning: '',
        riskAssessment: '',
        exitReasoning: '',
        postTradeReview: '',
        lessonsLearned: '',
        mistakesAndRuleViolations: '',
      },
      revisionHistory: [],
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const computed = recalculateTradeMetrics(rawRecord);
    validTrades.push(computed);
    if (externalTradeId) existingExternalIds.add(externalTradeId);
    existingFingerprints.add(fp);
  }

  return { batchId, detectedFormat, validTrades, duplicateRows, errorRows };
}
