import type {
  AdapterMeta,
  Bar,
  FootprintLevel,
  Instrument,
  OrderBook,
  TapeEntry,
  Timeframe,
} from '../types/mevo';

export const INSTRUMENTS: Instrument[] = [
  { symbol: 'BTCUSD', name: 'Bitcoin / USD', assetClass: 'Crypto', exchange: 'SYNTH-CEX', base: 68420, dec: 2, vol: 0.011 },
  { symbol: 'ETHUSD', name: 'Ethereum / USD', assetClass: 'Crypto', exchange: 'SYNTH-CEX', base: 3520, dec: 2, vol: 0.014 },
  { symbol: 'SOLUSD', name: 'Solana / USD', assetClass: 'Crypto', exchange: 'SYNTH-CEX', base: 164.5, dec: 2, vol: 0.022 },
  { symbol: 'XAUUSD', name: 'Gold Spot / USD', assetClass: 'Commodities', exchange: 'SYNTH-OTC', base: 2385.4, dec: 2, vol: 0.005 },
  { symbol: 'EURUSD', name: 'Euro / US Dollar', assetClass: 'FX', exchange: 'SYNTH-ECN', base: 1.0842, dec: 4, vol: 0.0022 },
  { symbol: 'USDZAR', name: 'US Dollar / SA Rand', assetClass: 'FX', exchange: 'SYNTH-ECN', base: 18.245, dec: 3, vol: 0.0045 },
  { symbol: 'SPX500', name: 'S&P 500 Index CFD', assetClass: 'Indices', exchange: 'SYNTH-IDX', base: 5412.5, dec: 1, vol: 0.0045 },
  { symbol: 'NDX100', name: 'Nasdaq 100 Index', assetClass: 'Indices', exchange: 'SYNTH-IDX', base: 19240.0, dec: 1, vol: 0.0068 },
  { symbol: 'NVDA', name: 'NVIDIA Corp (Sim)', assetClass: 'Equities', exchange: 'SYNTH-EQ', base: 128.4, dec: 2, vol: 0.018 },
  { symbol: 'AAPL', name: 'Apple Inc (Sim)', assetClass: 'Equities', exchange: 'SYNTH-EQ', base: 214.6, dec: 2, vol: 0.009 },
];

export const TF_MS: Record<Timeframe, number> = {
  '1m': 60e3,
  '5m': 300e3,
  '15m': 900e3,
  '1h': 3600e3,
  '4h': 14400e3,
  '1D': 86400e3,
  '1W': 604800e3,
};

export function seededRandom(seed: number): () => number {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

export function hashStr(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h = Math.imul(h ^ str.charCodeAt(i), 16777619);
  }
  return Math.abs(h);
}

export function instOf(sym: string): Instrument {
  return INSTRUMENTS.find((x) => x.symbol === sym) || INSTRUMENTS[0];
}

export function fmtPx(px: number | null | undefined, sym: string): string {
  if (px == null || Number.isNaN(px)) return 'N/A';
  return Number(px).toLocaleString('en-US', {
    minimumFractionDigits: instOf(sym).dec,
    maximumFractionDigits: instOf(sym).dec,
  });
}

export class MarketDataAdapter {
  mode: 'synthetic' | 'disconnected';
  customSeries: Record<string, Bar[]>;

  constructor(mode: 'synthetic' | 'disconnected' = 'synthetic') {
    this.mode = mode;
    this.customSeries = {};
  }

  getMeta(sym: string): AdapterMeta {
    const inst = instOf(sym);
    if (this.mode === 'disconnected') {
      return {
        provider: 'None (Disconnected)',
        exchange: 'N/A',
        status: 'OFFLINE',
        hasL2: false,
        hasFootprint: false,
        resolution: 'N/A',
        timestamp: null,
      };
    }
    const isCustom = Boolean(this.customSeries[sym]);
    return {
      provider: isCustom ? 'Local CSV/JSON Import' : 'MEVO Synthetic Research Adapter',
      exchange: isCustom ? 'USER-FILE' : inst.exchange,
      status: isCustom ? 'STATIC FILE' : 'SYNTHETIC · DELAYED',
      hasL2: !isCustom,
      hasFootprint: !isCustom,
      resolution: 'OHLCV + Sim L2',
      timestamp: new Date().toISOString(),
    };
  }

  getBars(symbol: string, tf: Timeframe, count = 260): Bar[] {
    if (this.mode === 'disconnected') return [];
    const custom = this.customSeries[symbol];
    if (custom && custom.length) return custom.slice();

    const inst = instOf(symbol);
    const rng = seededRandom(hashStr(`${symbol}|${tf}`));
    const stepMs = TF_MS[tf] || 3600e3;
    const tfScale = Math.sqrt(stepMs / 3600e3);
    const now = Math.floor(Date.now() / stepMs) * stepMs;
    let price = inst.base * (0.94 + rng() * 0.08);
    const bars: Bar[] = [];
    let trend = (rng() - 0.48) * 0.0025;

    for (let i = count; i >= 0; i--) {
      if (i % 28 === 0) trend = (rng() - 0.48) * 0.004 * tfScale;
      const t = now - i * stepMs;
      const o = price;
      const drift = trend + (rng() - 0.495) * inst.vol * tfScale;
      const c = Math.max(inst.base * 0.3, o * (1 + drift));
      const wickUp = Math.abs((rng() - 0.2) * inst.vol * tfScale * 0.65);
      const wickDn = Math.abs((rng() - 0.2) * inst.vol * tfScale * 0.65);
      const h = Math.max(o, c) * (1 + wickUp);
      const l = Math.min(o, c) * (1 - wickDn);
      const vol = Math.round((800 + rng() * 4200) * (1 + Math.abs(drift) * 45));
      const deltaRatio = (c - o) / (h - l || 1);
      const buyVol = Math.round(vol * (0.5 + deltaRatio * 0.32));
      const sellVol = Math.max(0, vol - buyVol);
      bars.push({ t, o, h, l, c, v: vol, buyVol, sellVol, delta: buyVol - sellVol });
      price = c;
    }
    return bars;
  }

  getOrderBook(symbol: string, lastBar: Bar | undefined): OrderBook | null {
    if (this.mode === 'disconnected' || !lastBar || this.customSeries[symbol]) return null;
    const inst = instOf(symbol);
    const rng = seededRandom(hashStr(`${symbol}|book|${Math.round(lastBar.c * 100)}`));
    const tick = Math.pow(10, -inst.dec) * (inst.base > 1000 ? 50 : inst.base > 100 ? 5 : 2);
    const mid = lastBar.c;
    const bids = [];
    const asks = [];
    for (let i = 1; i <= 12; i++) {
      bids.push({ px: mid - tick * i, sz: +(0.4 + rng() * 14.5).toFixed(2) });
      asks.push({ px: mid + tick * i, sz: +(0.4 + rng() * 14.5).toFixed(2) });
    }
    return { mid, tick, bids, asks, spread: +(asks[0].px - bids[0].px).toFixed(inst.dec) };
  }

  getFootprint(symbol: string, bar: Bar | undefined): FootprintLevel[] | null {
    if (this.mode === 'disconnected' || !bar || this.customSeries[symbol]) return null;
    const inst = instOf(symbol);
    const rng = seededRandom(hashStr(`${symbol}|fp|${bar.t}`));
    const rows = 10;
    const step = (bar.h - bar.l) / rows || Math.pow(10, -inst.dec);
    const levels: FootprintLevel[] = [];
    for (let i = rows; i >= 0; i--) {
      const px = bar.l + step * i;
      const weight = 0.4 + (1 - Math.abs(i / rows - 0.5) * 1.4);
      const bid = Math.round(rng() * 180 * weight);
      const ask = Math.round(rng() * 180 * weight);
      levels.push({
        px,
        bid,
        ask,
        delta: ask - bid,
        imbBuy: ask > bid * 2.4 && ask > 35,
        imbSell: bid > ask * 2.4 && bid > 35,
      });
    }
    return levels;
  }

  getTimeAndSales(symbol: string, lastBar: Bar | undefined): TapeEntry[] | null {
    if (this.mode === 'disconnected' || !lastBar || this.customSeries[symbol]) return null;
    const rng = seededRandom(hashStr(`${symbol}|ts|${Math.round(lastBar.c * 10)}`));
    const list: TapeEntry[] = [];
    let ts = Date.now();
    for (let i = 0; i < 18; i++) {
      ts -= Math.round(300 + rng() * 1800);
      const side: 'BUY' | 'SELL' = rng() > 0.48 ? 'BUY' : 'SELL';
      const px = lastBar.c + (rng() - 0.5) * (lastBar.h - lastBar.l) * 0.2;
      list.push({ ts, px, sz: +(0.05 + rng() * 4.2).toFixed(2), side });
    }
    return list;
  }
}
