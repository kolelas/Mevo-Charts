import type { Bar, IndicatorMeta } from '../types/mevo';
import { hashStr, seededRandom } from './marketData';

export const IND_CATALOG: IndicatorMeta[] = [
  { id: 'ema', name: 'EMA', full: 'Exponential Moving Average', cat: 'Trend', overlay: true, period: 20, color: '#2563EB' },
  { id: 'sma', name: 'SMA', full: 'Simple Moving Average', cat: 'Trend', overlay: true, period: 50, color: '#7FA8D9' },
  { id: 'wma', name: 'WMA', full: 'Weighted Moving Average', cat: 'Trend', overlay: true, period: 21, color: '#B48EAD' },
  { id: 'hma', name: 'HMA', full: 'Hull Moving Average', cat: 'Trend', overlay: true, period: 16, color: '#88C0D0' },
  { id: 'vwap', name: 'VWAP', full: 'Session VWAP', cat: 'Volume', overlay: true, period: 0, color: '#60A5FA' },
  { id: 'bb', name: 'Bollinger Bands', full: 'Bollinger Bands (20, 2)', cat: 'Volatility', overlay: true, period: 20, color: '#6380A6' },
  { id: 'kc', name: 'Keltner Channels', full: 'Keltner Channels (20, 1.5)', cat: 'Volatility', overlay: true, period: 20, color: '#5E9B95' },
  { id: 'supertrend', name: 'Supertrend', full: 'Supertrend (10, 3)', cat: 'Trend', overlay: true, period: 10, color: '#2EC4B6' },
  { id: 'ichimoku', name: 'Ichimoku', full: 'Ichimoku Cloud (9,26)', cat: 'Structure', overlay: true, period: 26, color: '#8FBCBB' },
  { id: 'pivots', name: 'Pivot Points', full: 'Floor Pivot Levels', cat: 'Structure', overlay: true, period: 24, color: '#9AA5B4' },
  { id: 'rsi', name: 'RSI', full: 'Relative Strength Index', cat: 'Momentum', overlay: false, period: 14, color: '#2563EB' },
  { id: 'macd', name: 'MACD', full: 'MACD (12, 26, 9)', cat: 'Momentum', overlay: false, period: 12, color: '#2EC4B6' },
  { id: 'cci', name: 'CCI', full: 'Commodity Channel Index', cat: 'Momentum', overlay: false, period: 20, color: '#A3BE8C' },
  { id: 'adx', name: 'ADX', full: 'Average Directional Index', cat: 'Trend', overlay: false, period: 14, color: '#E2A856' },
  { id: 'atr', name: 'ATR', full: 'Average True Range', cat: 'Volatility', overlay: false, period: 14, color: '#B48EAD' },
  { id: 'stoch', name: 'Stochastic', full: 'Stochastic Oscillator', cat: 'Momentum', overlay: false, period: 14, color: '#7FA8D9' },
  { id: 'obv', name: 'OBV', full: 'On-Balance Volume', cat: 'Volume', overlay: false, period: 0, color: '#2EC4B6' },
  { id: 'mfi', name: 'MFI', full: 'Money Flow Index', cat: 'Volume', overlay: false, period: 14, color: '#E05A5A' },
];

export const IND_DESC: Record<string, { tag: string; date: string; desc: string }> = {
  ema: { tag: 'New', date: 'Built-in', desc: 'Weights recent closes more heavily than older bars to track short- and medium-term trend direction with reduced lag. Often paired with slower SMAs or VWAP for pullback context.' },
  sma: { tag: 'Built-in', date: 'Built-in', desc: 'Arithmetic average of closing prices over the selected lookback period. Smooths noise to highlight baseline regime bias and dynamic support or resistance.' },
  wma: { tag: 'Built-in', date: 'Built-in', desc: 'Assigns linearly increasing weights to recent bars so turning points register faster than an equal-weighted moving average.' },
  hma: { tag: 'Built-in', date: 'Built-in', desc: 'Hull Moving Average minimizes lag while preserving smoothness using weighted moving averages of half and square-root periods.' },
  vwap: { tag: 'Order flow', date: 'Session', desc: 'Volume-Weighted Average Price tracks the average price weighted by volume across the session, commonly watched as an institutional execution benchmark.' },
  bb: { tag: 'Built-in', date: 'Volatility', desc: 'Plots upper and lower standard-deviation envelopes around a moving average to visualize volatility expansion, squeezes, and mean-reversion extremes.' },
  kc: { tag: 'Built-in', date: 'Volatility', desc: 'ATR-based envelopes around an exponential moving average. Comparing Keltner Channels with Bollinger Bands highlights volatility compression.' },
  supertrend: { tag: 'New', date: 'Trend', desc: 'Trailing ATR-derived trend band designed to distinguish directional expansion from pullbacks across intraday and swing timeframes.' },
  ichimoku: { tag: 'Built-in', date: 'Structure', desc: 'Displays Conversion and Base equilibrium lines derived from rolling midpoint ranges to frame momentum balance and structural drift.' },
  pivots: { tag: 'Built-in', date: 'Structure', desc: 'Plots classical floor pivot reference levels (PP, R1, S1) computed from the prior visible range high, low, and close.' },
  rsi: { tag: 'Built-in', date: 'Momentum', desc: 'Oscillator bounded between 0 and 100 comparing average gains against losses to flag stretched momentum conditions and potential divergences.' },
  macd: { tag: 'Built-in', date: 'Momentum', desc: 'Measures the spread between 12- and 26-period EMAs with a 9-period signal line and histogram to track momentum acceleration.' },
  cci: { tag: 'Built-in', date: 'Momentum', desc: 'Measures deviation of typical price from its rolling mean scaled by mean absolute deviation to highlight cyclical extremes.' },
  adx: { tag: 'Built-in', date: 'Trend', desc: 'Quantifies directional trend strength without specifying direction, helping separate ranging environments from sustained moves.' },
  atr: { tag: 'Built-in', date: 'Volatility', desc: 'Average True Range captures absolute bar-to-bar volatility including gaps, useful for volatility sizing and regime checks.' },
  stoch: { tag: 'Built-in', date: 'Momentum', desc: 'Positions the latest close relative to the high-low range over the lookback window to identify upper/lower range pressure.' },
  obv: { tag: 'Order flow', date: 'Volume', desc: 'Running cumulative volume total adding volume on up-closes and subtracting on down-closes to assess buying vs. selling participation.' },
  mfi: { tag: 'Order flow', date: 'Volume', desc: 'Volume-weighted momentum oscillator (0–100) combining typical price direction with traded volume.' },
};

export function calcSMA(arr: number[], p: number): (number | null)[] {
  const out: (number | null)[] = new Array(arr.length).fill(null);
  let sum = 0;
  for (let i = 0; i < arr.length; i++) {
    sum += arr[i];
    if (i >= p) sum -= arr[i - p];
    if (i >= p - 1) out[i] = sum / p;
  }
  return out;
}

export function calcEMA(arr: (number | null)[], p: number): (number | null)[] {
  const out: (number | null)[] = new Array(arr.length).fill(null);
  const k = 2 / (p + 1);
  let prev: number | null = null;
  for (let i = 0; i < arr.length; i++) {
    const val = arr[i];
    if (val == null) continue;
    prev = prev == null ? val : val * k + prev * (1 - k);
    if (i >= p - 1) out[i] = prev;
  }
  return out;
}

export function calcWMA(arr: number[], p: number): (number | null)[] {
  const out: (number | null)[] = new Array(arr.length).fill(null);
  const denom = (p * (p + 1)) / 2;
  for (let i = p - 1; i < arr.length; i++) {
    let s = 0;
    for (let j = 0; j < p; j++) s += arr[i - p + 1 + j] * (j + 1);
    out[i] = s / denom;
  }
  return out;
}

export function calcHMA(arr: number[], p: number): (number | null)[] {
  const half = Math.max(1, Math.floor(p / 2));
  const sq = Math.max(1, Math.floor(Math.sqrt(p)));
  const w1 = calcWMA(arr, half);
  const w2 = calcWMA(arr, p);
  const diff = arr.map((_, i) => (w1[i] != null && w2[i] != null ? 2 * w1[i]! - w2[i]! : null));
  const out: (number | null)[] = new Array(arr.length).fill(null);
  const denom = (sq * (sq + 1)) / 2;
  for (let i = 0; i < diff.length; i++) {
    if (i < p + sq) continue;
    let ok = true;
    let s = 0;
    for (let j = 0; j < sq; j++) {
      const v = diff[i - sq + 1 + j];
      if (v == null) {
        ok = false;
        break;
      }
      s += v * (j + 1);
    }
    if (ok) out[i] = s / denom;
  }
  return out;
}

export function calcATR(bars: Bar[], p = 14): (number | null)[] {
  const tr = bars.map((b, i) => {
    if (i === 0) return b.h - b.l;
    const pc = bars[i - 1].c;
    return Math.max(b.h - b.l, Math.abs(b.h - pc), Math.abs(b.l - pc));
  });
  return calcEMA(tr, p);
}

export function calcRSI(closes: number[], p = 14): (number | null)[] {
  const out: (number | null)[] = new Array(closes.length).fill(null);
  let ag = 0;
  let al = 0;
  for (let i = 1; i < closes.length; i++) {
    const d = closes[i] - closes[i - 1];
    const g = d > 0 ? d : 0;
    const l = d < 0 ? -d : 0;
    if (i <= p) {
      ag += g;
      al += l;
      if (i === p) {
        ag /= p;
        al /= p;
        out[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
      }
    } else {
      ag = (ag * (p - 1) + g) / p;
      al = (al * (p - 1) + l) / p;
      out[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
    }
  }
  return out;
}

export function calcVWAP(bars: Bar[]): number[] {
  let pv = 0;
  let vv = 0;
  return bars.map((b) => {
    const tp = (b.h + b.l + b.c) / 3;
    pv += tp * b.v;
    vv += b.v;
    return vv > 0 ? pv / vv : tp;
  });
}

export function calcBB(closes: number[], p = 20, mult = 2) {
  const mid = calcSMA(closes, p);
  const up: (number | null)[] = new Array(closes.length).fill(null);
  const dn: (number | null)[] = new Array(closes.length).fill(null);
  for (let i = p - 1; i < closes.length; i++) {
    let s = 0;
    for (let j = i - p + 1; j <= i; j++) s += Math.pow(closes[j] - mid[i]!, 2);
    const sd = Math.sqrt(s / p);
    up[i] = mid[i]! + sd * mult;
    dn[i] = mid[i]! - sd * mult;
  }
  return { mid, up, dn };
}

export function calcMACD(closes: number[]) {
  const e12 = calcEMA(closes, 12);
  const e26 = calcEMA(closes, 26);
  const macd = closes.map((_, i) => (e12[i] != null && e26[i] != null ? e12[i]! - e26[i]! : null));
  const sig = calcEMA(macd, 9);
  const hist = macd.map((m, i) => (m != null && sig[i] != null ? m - sig[i]! : null));
  return { macd, sig, hist };
}

export function calcOBV(bars: Bar[]): number[] {
  const out = [0];
  for (let i = 1; i < bars.length; i++) {
    out.push(out[i - 1] + (bars[i].c > bars[i - 1].c ? bars[i].v : bars[i].c < bars[i - 1].c ? -bars[i].v : 0));
  }
  return out;
}

export function calcCCI(bars: Bar[], p = 20): (number | null)[] {
  const tp = bars.map((b) => (b.h + b.l + b.c) / 3);
  const sma = calcSMA(tp, p);
  return tp.map((v, i) => {
    if (sma[i] == null) return null;
    let md = 0;
    for (let j = i - p + 1; j <= i; j++) md += Math.abs(tp[j] - sma[i]!);
    md /= p;
    return md === 0 ? 0 : (v - sma[i]!) / (0.015 * md);
  });
}

export function calcStoch(bars: Bar[], p = 14): (number | null)[] {
  return bars.map((b, i) => {
    if (i < p - 1) return null;
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - p + 1; j <= i; j++) {
      hh = Math.max(hh, bars[j].h);
      ll = Math.min(ll, bars[j].l);
    }
    return hh === ll ? 50 : ((b.c - ll) / (hh - ll)) * 100;
  });
}

export function calcMFI(bars: Bar[], p = 14): (number | null)[] {
  const tp = bars.map((b) => (b.h + b.l + b.c) / 3);
  return bars.map((_, i) => {
    if (i < p) return null;
    let pos = 0;
    let neg = 0;
    for (let j = i - p + 1; j <= i; j++) {
      const mf = tp[j] * bars[j].v;
      if (tp[j] >= tp[j - 1]) pos += mf;
      else neg += mf;
    }
    return neg === 0 ? 100 : 100 - 100 / (1 + pos / neg);
  });
}

export function calcHeikinAshi(bars: Bar[]): Bar[] {
  const out: Bar[] = [];
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    const c = (b.o + b.h + b.l + b.c) / 4;
    const o = i === 0 ? (b.o + b.c) / 2 : (out[i - 1].o + out[i - 1].c) / 2;
    out.push({ ...b, o, c, h: Math.max(b.h, o, c), l: Math.min(b.l, o, c) });
  }
  return out;
}

export function calcADX(bars: Bar[], p = 14) {
  const len = bars.length;
  const adx: (number | null)[] = new Array(len).fill(null);
  const pdi: (number | null)[] = new Array(len).fill(null);
  const mdi: (number | null)[] = new Array(len).fill(null);
  if (len < p + 2) return { adx, pdi, mdi };
  const tr = [0];
  const pdm = [0];
  const mdm = [0];
  for (let i = 1; i < len; i++) {
    const up = bars[i].h - bars[i - 1].h;
    const dn = bars[i - 1].l - bars[i].l;
    pdm.push(up > dn && up > 0 ? up : 0);
    mdm.push(dn > up && dn > 0 ? dn : 0);
    tr.push(Math.max(bars[i].h - bars[i].l, Math.abs(bars[i].h - bars[i - 1].c), Math.abs(bars[i].l - bars[i - 1].c)));
  }
  let sTR = 0;
  let sP = 0;
  let sM = 0;
  const dx: (number | null)[] = new Array(len).fill(null);
  for (let i = 1; i < len; i++) {
    if (i <= p) {
      sTR += tr[i];
      sP += pdm[i];
      sM += mdm[i];
    } else {
      sTR = sTR - sTR / p + tr[i];
      sP = sP - sP / p + pdm[i];
      sM = sM - sM / p + mdm[i];
    }
    if (i >= p && sTR > 0) {
      pdi[i] = (100 * sP) / sTR;
      mdi[i] = (100 * sM) / sTR;
      const denom = pdi[i]! + mdi[i]!;
      dx[i] = denom === 0 ? 0 : (100 * Math.abs(pdi[i]! - mdi[i]!)) / denom;
    }
  }
  let aSum = 0;
  let aCnt = 0;
  let prevA: number | null = null;
  for (let i = p; i < len; i++) {
    if (dx[i] == null) continue;
    if (prevA == null) {
      aSum += dx[i]!;
      aCnt++;
      if (aCnt === p) {
        prevA = aSum / p;
        adx[i] = prevA;
      }
    } else {
      prevA = (prevA * (p - 1) + dx[i]!) / p;
      adx[i] = prevA;
    }
  }
  return { adx, pdi, mdi };
}

export function calcSupertrend(bars: Bar[], p = 10, mult = 3) {
  const atr = calcATR(bars, p);
  const st: (number | null)[] = new Array(bars.length).fill(null);
  const dir: number[] = new Array(bars.length).fill(1);
  let fUp: number | null = null;
  let fDn: number | null = null;
  let curDir = 1;
  for (let i = 0; i < bars.length; i++) {
    if (atr[i] == null) continue;
    const hl2 = (bars[i].h + bars[i].l) / 2;
    const bUp = hl2 + mult * atr[i]!;
    const bDn = hl2 - mult * atr[i]!;
    if (fUp == null || fDn == null) {
      fUp = bUp;
      fDn = bDn;
    } else {
      fUp = bUp < fUp || bars[i - 1].c > fUp ? bUp : fUp;
      fDn = bDn > fDn || bars[i - 1].c < fDn ? bDn : fDn;
    }
    if (bars[i].c > fUp) curDir = 1;
    else if (bars[i].c < fDn) curDir = -1;
    dir[i] = curDir;
    st[i] = curDir === 1 ? fDn : fUp;
  }
  return { st, dir };
}

export function calcRenko(bars: Bar[]): Bar[] {
  if (!bars.length) return [];
  const avgRange = bars.reduce((s, b) => s + (b.h - b.l), 0) / bars.length || 1;
  const brick = Math.max(avgRange * 0.85, bars[0].c * 0.002);
  const out: Bar[] = [];
  let ref = Math.floor(bars[0].c / brick) * brick;
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    let guard = 0;
    while (b.c - ref >= brick && guard++ < 8) {
      out.push({ t: b.t, o: ref, c: ref + brick, h: ref + brick, l: ref, v: b.v, buyVol: b.buyVol, sellVol: b.sellVol, delta: b.delta });
      ref += brick;
    }
    guard = 0;
    while (ref - b.c >= brick && guard++ < 8) {
      out.push({ t: b.t, o: ref, c: ref - brick, h: ref, l: ref - brick, v: b.v, buyVol: b.buyVol, sellVol: b.sellVol, delta: b.delta });
      ref -= brick;
    }
  }
  return out.length >= 20 ? out.slice(-bars.length) : bars;
}

export function calcRangeBars(bars: Bar[]): Bar[] {
  if (!bars.length) return [];
  const avgRange = bars.reduce((s, b) => s + (b.h - b.l), 0) / bars.length || 1;
  const target = Math.max(avgRange * 0.9, bars[0].c * 0.0025);
  const out: Bar[] = [];
  let cur: Bar = { ...bars[0] };
  for (let i = 1; i < bars.length; i++) {
    const b = bars[i];
    cur.h = Math.max(cur.h, b.h);
    cur.l = Math.min(cur.l, b.l);
    cur.c = b.c;
    cur.v += b.v;
    cur.delta = (cur.delta || 0) + (b.delta || 0);
    if (cur.h - cur.l >= target) {
      out.push(cur);
      cur = { t: b.t, o: b.c, h: b.c, l: b.c, c: b.c, v: 0, buyVol: 0, sellVol: 0, delta: 0 };
    }
  }
  if (cur.v > 0) out.push(cur);
  return out.length >= 20 ? out : bars;
}

export function drawIndPreview(canvas: HTMLCanvasElement | null, id: string): void {
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const w = Math.max(120, Math.floor(rect.width || 220));
  const h = Math.max(68, Math.floor(rect.height || 124));
  const dpr = window.devicePixelRatio || 1;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#070B14';
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = 'rgba(31,38,48,0.55)';
  ctx.lineWidth = 1;
  for (let i = 1; i < 4; i++) {
    const y = (h / 4) * i;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  const meta = IND_CATALOG.find((m) => m.id === id) || IND_CATALOG[0];
  const rng = seededRandom(hashStr(`prev|${id}`));
  const n = 36;
  const bars = [];
  let p = 50;
  for (let i = 0; i < n; i++) {
    const o = p;
    const d = (rng() - 0.46) * 5.2 + (id === 'supertrend' || id === 'ema' ? 0.55 : 0);
    const c = o + d;
    const hi = Math.max(o, c) + rng() * 2.4;
    const lo = Math.min(o, c) - rng() * 2.4;
    bars.push({ o, c, h: hi, l: lo });
    p = c;
  }
  const min = Math.min(...bars.map((b) => b.l)) - 2;
  const max = Math.max(...bars.map((b) => b.h)) + 2;
  const mainH = meta.overlay ? h - 10 : h * 0.62;
  const toY = (v: number) => mainH - ((v - min) / (max - min || 1)) * (mainH - 12) - 4;
  const step = (w - 16) / n;

  bars.forEach((b, i) => {
    const x = 8 + i * step + step / 2;
    const col = b.c >= b.o ? '#2EC4B6' : '#E05A5A';
    ctx.strokeStyle = col;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, toY(b.h));
    ctx.lineTo(x, toY(b.l));
    ctx.stroke();
    const yo = toY(b.o);
    const yc = toY(b.c);
    ctx.fillStyle = col;
    ctx.fillRect(x - Math.max(1, step * 0.28), Math.min(yo, yc), Math.max(1.8, step * 0.56), Math.max(1.2, Math.abs(yc - yo)));
  });

  const drawCurve = (vals: number[], col: string, lw = 1.6, dash: number[] | null = null) => {
    ctx.save();
    ctx.strokeStyle = col;
    ctx.lineWidth = lw;
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    vals.forEach((v, i) => {
      const x = 8 + i * step + step / 2;
      const y = toY(v);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();
    ctx.restore();
  };

  const closes = bars.map((b) => b.c);
  if (meta.overlay) {
    if (id === 'bb' || id === 'kc') {
      const sm = closes.map((_, i) => closes.slice(Math.max(0, i - 5), i + 1).reduce((a, c) => a + c, 0) / Math.min(i + 1, 6));
      drawCurve(sm, meta.color, 1, [3, 2]);
      drawCurve(sm.map((v) => v + 4.8), meta.color, 1.3);
      drawCurve(sm.map((v) => v - 4.8), meta.color, 1.3);
    } else if (id === 'pivots') {
      [min + (max - min) * 0.72, min + (max - min) * 0.5, min + (max - min) * 0.28].forEach((lv, k) => {
        ctx.save();
        ctx.strokeStyle = k === 1 ? '#2563EB' : k === 0 ? '#E05A5A' : '#2EC4B6';
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(8, toY(lv));
        ctx.lineTo(w - 8, toY(lv));
        ctx.stroke();
        ctx.restore();
      });
    } else if (id === 'ichimoku') {
      const a = closes.map((_, i) => closes.slice(Math.max(0, i - 4), i + 1).reduce((x, y) => x + y, 0) / Math.min(i + 1, 5));
      const b = closes.map((_, i) => closes.slice(Math.max(0, i - 9), i + 1).reduce((x, y) => x + y, 0) / Math.min(i + 1, 10));
      drawCurve(a, '#2EC4B6', 1.3);
      drawCurve(b, '#E05A5A', 1.3);
    } else if (id === 'supertrend') {
      drawCurve(bars.map((b) => (b.h + b.l) / 2 - 3.6), '#2EC4B6', 1.7);
    } else {
      const ma = closes.map((_, i) => closes.slice(Math.max(0, i - 5), i + 1).reduce((a, c) => a + c, 0) / Math.min(i + 1, 6));
      drawCurve(ma, meta.color, 1.7, id === 'vwap' ? [4, 2] : null);
    }
  } else {
    const top = mainH + 5;
    const subH = h - top - 5;
    ctx.strokeStyle = '#1F2630';
    ctx.beginPath();
    ctx.moveTo(0, top - 2);
    ctx.lineTo(w, top - 2);
    ctx.stroke();
    ctx.fillStyle = 'rgba(13,17,24,0.85)';
    ctx.fillRect(0, top, w, subH);
    if (id === 'macd') {
      for (let i = 0; i < n; i++) {
        const val = Math.sin(i * 0.32) * (subH * 0.36);
        const x = 8 + i * step + step / 2;
        ctx.fillStyle = val >= 0 ? 'rgba(46,196,182,0.5)' : 'rgba(224,90,90,0.5)';
        ctx.fillRect(x - 1.5, top + subH / 2 - (val > 0 ? val : 0), 3, Math.abs(val));
      }
    }
    ctx.strokeStyle = meta.color;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const x = 8 + i * step + step / 2;
      const y = top + subH * 0.5 + Math.sin(i * 0.38 + id.length) * (subH * 0.34);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}
