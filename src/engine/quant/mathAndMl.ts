import type { Bar, QuantStatsReport } from '../../types/mevo';

function erfApprox(x: number): number {
  const sign = x >= 0 ? 1 : -1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    (((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t) *
      Math.exp(-ax * ax);
  return sign * y;
}

export function normalCdf(z: number): number {
  return 0.5 * (1 + erfApprox(z / Math.SQRT2));
}

const LANCZOS_COEFFS = [
  676.5203681218851,
  -1259.1392167224028,
  771.32342877765313,
  -176.61502916214059,
  12.507343278686905,
  -0.13857109526572012,
  9.9843695780195716e-6,
  1.5056327351493116e-7,
];

/**
 * Natural logarithm of the Gamma function via Lanczos approximation (g=7, n=9).
 */
export function logGamma(x: number): number {
  if (!Number.isFinite(x) || x <= 0) return Number.NaN;
  if (x < 0.5) {
    return Math.log(Math.PI / Math.sin(Math.PI * x)) - logGamma(1 - x);
  }
  const xm1 = x - 1;
  let sum = 0.99999999999980993;
  for (let i = 0; i < LANCZOS_COEFFS.length; i++) {
    sum += LANCZOS_COEFFS[i] / (xm1 + i + 1);
  }
  const t = xm1 + LANCZOS_COEFFS.length - 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (xm1 + 0.5) * Math.log(t) - t + Math.log(sum);
}

function betaContinuedFraction(a: number, b: number, x: number): number {
  const MAX_ITERS = 200;
  const EPS = 3e-12;
  const FPMIN = 1e-30;
  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;
  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= MAX_ITERS; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    h *= d * c;

    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c;
    if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}

/**
 * Regularized incomplete beta function I_x(a, b) via modified Lentz continued fraction.
 */
export function regularizedIncompleteBeta(x: number, a: number, b: number): number {
  if (!Number.isFinite(x) || !Number.isFinite(a) || !Number.isFinite(b) || a <= 0 || b <= 0) {
    return Number.NaN;
  }
  if (x <= 0) return 0;
  if (x >= 1) return 1;

  const bt = Math.exp(
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x)
  );
  if (x < (a + 1) / (a + b + 2)) {
    return (bt * betaContinuedFraction(a, b, x)) / a;
  }
  return 1 - (bt * betaContinuedFraction(b, a, 1 - x)) / b;
}

/**
 * Exact Student's t cumulative distribution function F(t; df) for df > 0.
 */
export function studentTCdf(t: number, df: number): number {
  if (!Number.isFinite(t) || !Number.isFinite(df) || df <= 0) return Number.NaN;
  if (t === 0) return 0.5;
  const x = df / (df + t * t);
  const ib = regularizedIncompleteBeta(x, df / 2, 0.5);
  return t > 0 ? 1 - 0.5 * ib : 0.5 * ib;
}

/**
 * Two-sided Student's t-distribution p-value: P(|T_df| >= |t|).
 */
export function twoSidedStudentTPValue(t: number, df: number): number {
  if (!Number.isFinite(t) || !Number.isFinite(df) || df <= 0) return Number.NaN;
  const x = df / (df + t * t);
  return Math.max(0, Math.min(1, regularizedIncompleteBeta(x, df / 2, 0.5)));
}

function twoSidedNormalPValue(z: number): number {
  const absZ = Math.abs(z);
  const cdf = normalCdf(absZ);
  return Math.max(0, Math.min(1, 2 * (1 - cdf)));
}

/**
 * Computes institutional quantitative statistics on OHLCV bars without
 * arbitrary confidence scores. Includes t-test, higher moments, linear fit,
 * Parkinson & EWMA volatility, anomaly detection, and Beta-Binomial posterior.
 */
export function computeQuantStats(bars: Bar[]): QuantStatsReport {
  if (bars.length < 10) {
    return {
      sampleSize: bars.length,
      meanReturnPct: null,
      stdDevPct: null,
      tStatistic: null,
      twoSidedPValue: null,
      skewness: null,
      excessKurtosis: null,
      linearSlopePerBar: null,
      linearRSquared: null,
      parkinsonVolPct: null,
      ewmaVolPct: null,
      volatilityRegime: 'INSUFFICIENT_DATA',
      latestReturnZScore: null,
      anomalousBarIndices: [],
      bayesianBullPosterior: null,
      empiricalUpRate: null,
    };
  }

  const returns: number[] = [];
  for (let i = 1; i < bars.length; i++) {
    const prev = bars[i - 1].c;
    const r = prev > 0 ? (bars[i].c - prev) / prev : 0;
    returns.push(r);
  }

  const n = returns.length;
  const mean = returns.reduce((s, r) => s + r, 0) / n;
  const diffs = returns.map((r) => r - mean);
  const m2 = diffs.reduce((s, d) => s + d * d, 0) / Math.max(1, n - 1);
  const std = Math.sqrt(m2);
  const tStat = std > 0 ? mean / (std / Math.sqrt(n)) : 0;
  const pVal = twoSidedNormalPValue(tStat);

  // Higher moments (skewness & excess kurtosis)
  const popStd = Math.sqrt(diffs.reduce((s, d) => s + d * d, 0) / n);
  const skewness =
    popStd > 0 ? diffs.reduce((s, d) => s + Math.pow(d / popStd, 3), 0) / n : 0;
  const excessKurtosis =
    popStd > 0 ? diffs.reduce((s, d) => s + Math.pow(d / popStd, 4), 0) / n - 3 : 0;

  // OLS Linear regression on closes (y_i vs index i)
  const len = bars.length;
  const xMean = (len - 1) / 2;
  const yMean = bars.reduce((s, b) => s + b.c, 0) / len;
  let num = 0;
  let denX = 0;
  let denY = 0;
  for (let i = 0; i < len; i++) {
    const dx = i - xMean;
    const dy = bars[i].c - yMean;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }
  const slope = denX > 0 ? num / denX : 0;
  const r2 = denX > 0 && denY > 0 ? Math.pow(num / Math.sqrt(denX * denY), 2) : 0;

  // Parkinson range volatility estimator
  const parkinsonSum = bars.reduce((s, b) => {
    if (b.l <= 0 || b.h <= 0) return s;
    const hl = Math.log(b.h / b.l);
    return s + hl * hl;
  }, 0);
  const parkinsonVol = Math.sqrt(parkinsonSum / (4 * len * Math.LN2));

  // RiskMetrics EWMA volatility (lambda = 0.94)
  const lambda = 0.94;
  let ewmaVar = m2;
  for (const r of returns) {
    ewmaVar = lambda * ewmaVar + (1 - lambda) * r * r;
  }
  const ewmaVol = Math.sqrt(ewmaVar);

  // Regime check comparing latest EWMA vs sample std
  const ratio = std > 0 ? ewmaVol / std : 1;
  const volatilityRegime: QuantStatsReport['volatilityRegime'] =
    ratio >= 1.6 ? 'EXTREME' : ratio >= 1.2 ? 'ELEVATED' : ratio <= 0.75 ? 'QUIET' : 'NORMAL';

  // Z-score anomalies (|z| >= 2.5)
  const anomalousBarIndices: number[] = [];
  if (std > 0) {
    for (let i = 0; i < returns.length; i++) {
      if (Math.abs((returns[i] - mean) / std) >= 2.5) {
        anomalousBarIndices.push(i + 1);
      }
    }
  }
  const latestZ = std > 0 ? (returns[returns.length - 1] - mean) / std : 0;

  // Empirical & Beta-Binomial Bayesian posterior (uninformative Beta(1,1) prior)
  const bullBars = bars.filter((b) => b.c >= b.o).length;
  const empiricalUpRate = bullBars / bars.length;
  const bayesianBullPosterior = (1 + bullBars) / (2 + bars.length);

  const mlClustering = classifyMarketClusters(bars);

  return {
    sampleSize: bars.length,
    meanReturnPct: mean * 100,
    stdDevPct: std * 100,
    tStatistic: tStat,
    twoSidedPValue: pVal,
    skewness,
    excessKurtosis,
    linearSlopePerBar: slope,
    linearRSquared: r2,
    parkinsonVolPct: parkinsonVol * 100,
    ewmaVolPct: ewmaVol * 100,
    volatilityRegime,
    latestReturnZScore: latestZ,
    anomalousBarIndices: anomalousBarIndices.slice(-10),
    bayesianBullPosterior,
    empiricalUpRate,
    mlClustering,
  };
}

/**
 * NBER Working Paper 7613 (Lo, Mamaysky & Wang, 2000) Nadaraya-Watson Gaussian Kernel Regression.
 * Smooths price series without parametric trend bias to extract local extrema objectively.
 */
export function calcGaussianKernelSmooth(values: number[], bandwidth = 3.0): number[] {
  const n = values.length;
  if (!n) return [];
  const h = Math.max(0.5, bandwidth);
  const windowHalf = Math.ceil(h * 3.5);
  const smoothed = new Array<number>(n);

  for (let i = 0; i < n; i++) {
    let wSum = 0;
    let ySum = 0;
    const jStart = Math.max(0, i - windowHalf);
    const jEnd = Math.min(n - 1, i + windowHalf);
    for (let j = jStart; j <= jEnd; j++) {
      const z = (i - j) / h;
      const w = Math.exp(-0.5 * z * z);
      wSum += w;
      ySum += w * values[j];
    }
    smoothed[i] = wSum > 0 ? ySum / wSum : values[i];
  }
  return smoothed;
}

/**
 * Algorithmic chart pattern recognition over symmetric Gaussian kernel-smoothed local extrema (NBER w7613 style).
 * IMPORTANT: Symmetric Gaussian smoothing uses future closes inside its window; results are explicitly tagged
 * `isRetrospectiveNonCausal: true` and must NOT be used as live causal entry signals.
 */
export function detectKernelPatterns(bars: Bar[], bandwidth = 2.6) {
  const patterns: Array<{
    pattern: 'DOUBLE_BOTTOM' | 'DOUBLE_TOP' | 'HEAD_AND_SHOULDERS' | 'INV_HEAD_AND_SHOULDERS' | 'COMPRESSION_TRIANGLE';
    startIndex: number;
    endIndex: number;
    direction: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    neckline: number | null;
    evidence: string;
    isRetrospectiveNonCausal: true;
    leakageWarning: string;
  }> = [];

  const RETROSPECTIVE_WARNING =
    'Symmetric Gaussian kernel smoothing uses future bars inside its window; suitable for retrospective visual research only, NOT causal real-time detection.';

  if (bars.length < 25) return patterns;
  const sliceStart = Math.max(0, bars.length - 160);
  const sub = bars.slice(sliceStart);
  const smooth = calcGaussianKernelSmooth(
    sub.map((b) => b.c),
    bandwidth
  );

  const extrema: Array<{ idx: number; kind: 'MAX' | 'MIN'; val: number }> = [];
  for (let i = 2; i < smooth.length - 2; i++) {
    if (smooth[i] > smooth[i - 1] && smooth[i] >= smooth[i + 1]) {
      extrema.push({ idx: i, kind: 'MAX', val: smooth[i] });
    } else if (smooth[i] < smooth[i - 1] && smooth[i] <= smooth[i + 1]) {
      extrema.push({ idx: i, kind: 'MIN', val: smooth[i] });
    }
  }

  // Scan consecutive extrema tuples (e0..e4) for H&S, Inv H&S, Double Top/Bottom, Triangle
  for (let k = 2; k < extrema.length; k++) {
    const e0 = extrema[k - 2];
    const e1 = extrema[k - 1];
    const e2 = extrema[k];

    // Double Bottom: MIN - MAX - MIN within 1.2% symmetry
    if (e0.kind === 'MIN' && e1.kind === 'MAX' && e2.kind === 'MIN') {
      const diff = Math.abs(e0.val - e2.val) / ((e0.val + e2.val) / 2 || 1);
      if (diff <= 0.012 && e1.val > Math.max(e0.val, e2.val) * 1.005) {
        patterns.push({
          pattern: 'DOUBLE_BOTTOM',
          startIndex: sliceStart + e0.idx,
          endIndex: sliceStart + e2.idx,
          direction: 'BULLISH',
          neckline: e1.val,
          evidence: `Kernel troughs #${sliceStart + e0.idx} (${e0.val.toFixed(2)}) & #${sliceStart + e2.idx} (${e2.val.toFixed(2)}) within ${(diff * 100).toFixed(2)}%; neckline=${e1.val.toFixed(2)}`,
          isRetrospectiveNonCausal: true,
          leakageWarning: RETROSPECTIVE_WARNING,
        });
      }
    }

    // Double Top: MAX - MIN - MAX within 1.2% symmetry
    if (e0.kind === 'MAX' && e1.kind === 'MIN' && e2.kind === 'MAX') {
      const diff = Math.abs(e0.val - e2.val) / ((e0.val + e2.val) / 2 || 1);
      if (diff <= 0.012 && e1.val < Math.min(e0.val, e2.val) * 0.995) {
        patterns.push({
          pattern: 'DOUBLE_TOP',
          startIndex: sliceStart + e0.idx,
          endIndex: sliceStart + e2.idx,
          direction: 'BEARISH',
          neckline: e1.val,
          evidence: `Kernel peaks #${sliceStart + e0.idx} (${e0.val.toFixed(2)}) & #${sliceStart + e2.idx} (${e2.val.toFixed(2)}) within ${(diff * 100).toFixed(2)}%; neckline=${e1.val.toFixed(2)}`,
          isRetrospectiveNonCausal: true,
          leakageWarning: RETROSPECTIVE_WARNING,
        });
      }
    }

    // 5-point Head & Shoulders / Inverse H&S / Compression Triangle
    if (k >= 4) {
      const a = extrema[k - 4];
      const b = extrema[k - 3];
      const c = extrema[k - 2];
      const d = extrema[k - 1];
      const e = extrema[k];

      if (a.kind === 'MAX' && b.kind === 'MIN' && c.kind === 'MAX' && d.kind === 'MIN' && e.kind === 'MAX') {
        const shSym = Math.abs(a.val - e.val) / ((a.val + e.val) / 2 || 1);
        if (c.val > a.val * 1.004 && c.val > e.val * 1.004 && shSym <= 0.025) {
          patterns.push({
            pattern: 'HEAD_AND_SHOULDERS',
            startIndex: sliceStart + a.idx,
            endIndex: sliceStart + e.idx,
            direction: 'BEARISH',
            neckline: (b.val + d.val) / 2,
            evidence: `Kernel LS=${a.val.toFixed(2)}, Head=${c.val.toFixed(2)}, RS=${e.val.toFixed(2)}, avg neckline=${((b.val + d.val) / 2).toFixed(2)}`,
            isRetrospectiveNonCausal: true,
            leakageWarning: RETROSPECTIVE_WARNING,
          });
        } else if (a.val > c.val && c.val > e.val && b.val < d.val) {
          patterns.push({
            pattern: 'COMPRESSION_TRIANGLE',
            startIndex: sliceStart + a.idx,
            endIndex: sliceStart + e.idx,
            direction: 'NEUTRAL',
            neckline: (e.val + d.val) / 2,
            evidence: `Converging kernel highs (${a.val.toFixed(2)}>${c.val.toFixed(2)}>${e.val.toFixed(2)}) & higher lows (${b.val.toFixed(2)}<${d.val.toFixed(2)})`,
            isRetrospectiveNonCausal: true,
            leakageWarning: RETROSPECTIVE_WARNING,
          });
        }
      }

      if (a.kind === 'MIN' && b.kind === 'MAX' && c.kind === 'MIN' && d.kind === 'MAX' && e.kind === 'MIN') {
        const shSym = Math.abs(a.val - e.val) / ((a.val + e.val) / 2 || 1);
        if (c.val < a.val * 0.996 && c.val < e.val * 0.996 && shSym <= 0.025) {
          patterns.push({
            pattern: 'INV_HEAD_AND_SHOULDERS',
            startIndex: sliceStart + a.idx,
            endIndex: sliceStart + e.idx,
            direction: 'BULLISH',
            neckline: (b.val + d.val) / 2,
            evidence: `Kernel LS=${a.val.toFixed(2)}, Head=${c.val.toFixed(2)}, RS=${e.val.toFixed(2)}, avg neckline=${((b.val + d.val) / 2).toFixed(2)}`,
            isRetrospectiveNonCausal: true,
            leakageWarning: RETROSPECTIVE_WARNING,
          });
        }
      }
    }
  }

  return patterns.slice(-6);
}

/**
 * Classifies rolling windows in (Efficiency Ratio × Range Volatility) space into 3 quantitative regimes
 * and computes out-of-sample directional Brier calibration score (no arbitrary confidence percentages).
 */
export function classifyMarketClusters(bars: Bar[], window = 14) {
  const clusterCounts: Record<'QUIET_MEAN_REVERTING' | 'TRENDING_EXPANSION' | 'HIGH_VOL_CHOP', number> = {
    QUIET_MEAN_REVERTING: 0,
    TRENDING_EXPANSION: 0,
    HIGH_VOL_CHOP: 0,
  };

  if (bars.length < window + 5) {
    return {
      currentCluster: 'QUIET_MEAN_REVERTING' as const,
      clusterCounts,
      directionalBrierScore: null,
      patterns: detectKernelPatterns(bars),
    };
  }

  const evalStart = Math.max(window, bars.length - 180);
  let currentCluster: 'QUIET_MEAN_REVERTING' | 'TRENDING_EXPANSION' | 'HIGH_VOL_CHOP' = 'QUIET_MEAN_REVERTING';

  // Compute median normalized true range over sample for scale-invariant volatility threshold
  const normRanges: number[] = [];
  for (let i = 1; i < bars.length; i++) {
    const rng = (bars[i].h - bars[i].l) / (bars[i].c || 1);
    normRanges.push(rng);
  }
  const sortedRng = normRanges.slice().sort((a, b) => a - b);
  const medianRng = sortedRng[Math.floor(sortedRng.length / 2)] || 0.005;

  // Rolling Bayesian empirical up-probability Brier score: BS = mean((p_t - outcome_{t+1})^2)
  let upWins = 1;
  let totalObs = 2; // Beta(1,1)
  let brierSum = 0;
  let brierCount = 0;

  for (let i = evalStart; i < bars.length; i++) {
    const pForecast = upWins / totalObs;
    const realizedUp = bars[i].c >= bars[i].o ? 1 : 0;
    brierSum += Math.pow(pForecast - realizedUp, 2);
    brierCount++;
    upWins += realizedUp;
    totalObs += 1;

    const netMove = Math.abs(bars[i].c - bars[i - window].c);
    let pathLen = 0;
    let avgRng = 0;
    for (let j = i - window + 1; j <= i; j++) {
      pathLen += Math.abs(bars[j].c - bars[j - 1].c);
      avgRng += (bars[j].h - bars[j].l) / (bars[j].c || 1);
    }
    avgRng /= window;
    const efficiency = pathLen > 0 ? netMove / pathLen : 0;

    if (efficiency >= 0.42) {
      currentCluster = 'TRENDING_EXPANSION';
    } else if (avgRng >= medianRng * 1.25) {
      currentCluster = 'HIGH_VOL_CHOP';
    } else {
      currentCluster = 'QUIET_MEAN_REVERTING';
    }
    clusterCounts[currentCluster]++;
  }

  return {
    currentCluster,
    clusterCounts,
    directionalBrierScore: brierCount > 0 ? brierSum / brierCount : null,
    patterns: detectKernelPatterns(bars),
  };
}
