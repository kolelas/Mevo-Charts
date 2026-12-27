import type { KnowledgeEntry } from '../types.ts';

export const QUANTITATIVE_RESEARCH_ENTRIES: KnowledgeEntry[] = [
  {
    id: 'quant-hypothesis-moments-fat-tails',
    domain: 'quantitative_research',
    specialistRoles: ['statistics_hypothesis_specialist', 'quantitative_research_specialist'],
    title: 'Return Distributions, T-Stat / Two-Sided P-Values, Skewness & Excess Kurtosis',
    summary:
      'MEVO computes exact two-sided normal/t inference, skewness, and excess kurtosis (`kurtosis - 3`), highlighting leptokurtic fat tails where Gaussian VaR underestimates tail risk.',
    conceptExplanation:
      'Financial return series violate textbook i.i.d. Gaussian assumptions: asset returns typically display heavy tails (`excess kurtosis >> 0`) and asymmetric tail skew (crash asymmetry in risk assets, positive right-skew spikes in volatility bursts). Evaluating mean return drift requires computing the sample t-statistic (`t = mean / (s / sqrt(N))`) and two-sided p-value alongside sample size `N`, because small `N < 30` yields noisy variance estimates and wide confidence uncertainty.',
    aliases: ['t-statistic', 'p-value', 'skewness', 'excess kurtosis', 'fat tails', 'normality'],
    keywords: ['t-stat', 'p-value', 'skewness', 'kurtosis', 'excess kurtosis', 'fat tails', 'sample size', 'normal'],
    formula: 't = mean(r) / (s / sqrt(N)); Skew = m3 / s^3; ExcessKurt = (m4 / s^4) - 3',
    mevoImplementationNotes:
      'Implemented directly in `computeQuantStats` (`src/engine/quant/mathAndMl.ts`). Reports annualised drift, Sharpe/Sortino proxies, skewness, excess kurtosis, and explicit minimum-sample caveats.',
    competingConventions:
      'Fisher excess kurtosis subtracts 3 (Gaussian = 0), whereas Pearson kurtosis leaves Gaussian = 3—MEVO uses Fisher Excess Kurtosis.',
    commonMisinterpretations: [
      'Treating a `p < 0.05` result after testing 40 parameter variations as genuine 95% edge without Bonferroni / Benjamini-Hochberg / White’s Reality Check correction.',
      'Measuring 5-sigma crashes under Normal tail tables (`1e-7`) when empirical crypto/equity excess kurtosis exceeds +5 to +15.',
    ],
    limitations: [
      'Autocorrelation and volatility clustering inflate naive t-statistics unless HAC/Newey-West or block-bootstrap adjustments are applied.',
    ],
    relatedEntryIds: ['quant-zscore-ols-anomalies', 'strat-overfitting-p-hacking'],
    sourceIds: ['src_mevo_quant_strategy', 'src_cfa_curriculum', 'src_nist_ai_rmf'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'quant-parkinson-ewma-volatility',
    domain: 'quantitative_research',
    specialistRoles: ['quantitative_research_specialist', 'statistics_hypothesis_specialist'],
    title: 'Parkinson High-Low Range Volatility & RiskMetrics EWMA (λ=0.94)',
    summary:
      'Parkinson estimation extracts ~5x more statistical efficiency per bar from intrabar `(High/Low)` dispersion than close-to-close variance, while RiskMetrics EWMA (`λ=0.94`) tracks fast volatility clustering.',
    conceptExplanation:
      'Close-to-close historical volatility ignores wide intrabar swings that close near open. Parkinson (1980) models intrabar driftless Brownian range via `ln(H/L)^2 / (4·ln(2))`. Meanwhile, RiskMetrics EWMA variance (`σ²_t = λ·σ²_{t-1} + (1-λ)·r²_{t-1}` with `λ = 0.94`) reacts sharply to fresh volatility shocks and decays geometrically without the cliff drop-off artifacts of fixed-window rolling variance.',
    aliases: ['parkinson volatility', 'ewma volatility', 'riskmetrics 0.94', 'range volatility'],
    keywords: ['parkinson', 'ewma', '0.94', 'lambda', 'volatility', 'variance', 'high low', 'riskmetrics'],
    formula: 'σ²_Parkinson = (1 / (4·N·ln2)) · Σ ln(H_i/L_i)^2; σ²_EWMA = 0.94·σ²_{t-1} + 0.06·r²_{t-1}',
    mevoImplementationNotes:
      'Exact equations implemented in `computeQuantStats` inside `src/engine/quant/mathAndMl.ts` (`λ = 0.94`, zero-guard on `H/L <= 0`).',
    competingConventions:
      'Parkinson assumes zero drift and continuous price paths (discrete jumps/weekend gaps bias Parkinson downward unless Garman-Klass or Rogers-Satchell extensions are added).',
    commonMisinterpretations: [
      'Annualizing `5m` or `1h` volatility by daily equity `sqrt(252)` instead of crypto 24/7 `365 × barsPerDay`.',
    ],
    limitations: [
      'Backward-looking realized variance gauges regime heat rather than forecasting news event jumps.',
    ],
    relatedEntryIds: ['ind-atr-volatility', 'quant-hypothesis-moments-fat-tails'],
    relatedIndicatorIds: ['atr'],
    sourceIds: ['src_riskmetrics_parkinson', 'src_mevo_quant_strategy', 'src_cfa_curriculum'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'quant-zscore-ols-anomalies',
    domain: 'quantitative_research',
    specialistRoles: ['quantitative_research_specialist', 'statistics_hypothesis_specialist'],
    title: 'OLS Regression Slope/R², Rolling Z-Score Anomalies & Stationarity',
    summary:
      'OLS trend fits quantify linear slope and variance explained (`R²`), while Z-scores standardize deviations in `σ` units—provided rolling baselines match the stationary scale.',
    conceptExplanation:
      'Ordinary Least Squares (`R²`) tells how closely log-price trajectory followed a straight trend line over `[t-N..t]`: smooth steady grinds exhibit `R² > 0.85` even at moderate slope, whereas spiky choppy swings yield low `R²`. Standardizing returns, volume, or spreads into Z-scores (`(x - μ) / σ`) normalizes cross-asset extremity flags (`|Z| > 2.5`), though raw non-stationary prices should NEVER have global lifetime Z-scores computed directly over trending decades.',
    aliases: ['ols regression', 'r squared', 'z-score', 'stationarity', 'regression channel', 'anomaly score'],
    keywords: ['ols', 'r2', 'r squared', 'slope', 'z-score', 'stationarity', 'standard deviation', 'mean reversion'],
    formula: 'Z = (x - μ_window) / σ_window; R² = 1 - SS_res / SS_tot',
    mevoImplementationNotes:
      'Implemented in `computeQuantStats` (`olsSlope`, `r2`, return/volume Z-scores) and visualized geometrically by `regression_trend` (`Regression Trend`) channel drawing.',
    competingConventions:
      'Apply OLS slopes on `ln(Close)` when comparing multi-year compounding assets so percentage acceleration stays linear.',
    commonMisinterpretations: [
      'Running correlation or OLS on raw trending price levels instead of log-returns (spurious correlation trap).',
    ],
    limitations: [
      'Finite rolling Z-score windows compress abruptly if variance spikes mid-window.',
    ],
    relatedEntryIds: ['quant-hypothesis-moments-fat-tails', 'draw-lines-channels-geometry'],
    relatedDrawingTools: ['regression_trend'],
    sourceIds: ['src_mevo_quant_strategy', 'src_cfa_curriculum'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'quant-bayesian-brier-updating',
    domain: 'quantitative_research',
    specialistRoles: ['statistics_hypothesis_specialist', 'quantitative_research_specialist'],
    title: 'Beta(1,1) Bayesian Posterior Updating, Brier Score & Anti-Fabrication Policy',
    summary:
      'Sequential signal outcomes update a Beta(α, β) posterior mean and credible interval cleanly, evaluated via Brier proper scoring—while forbidding invented "AI confidence percentages".',
    conceptExplanation:
      'Starting from an uninformative uniform `Beta(1, 1)` prior (`α_0 = 1, β_0 = 1`), `k` wins and `n - k` losses update the posterior exactly to `Beta(1 + k, 1 + n - k)` with posterior mean `(1+k)/(2+n)` that naturally shrinks small samples toward 50% instead of overclaiming 100% from 2 trades. Brier Score (`mean((p_i - y_i)^2)`) measures probability calibration honestly (`0.25` = naive 50/50 coin flip). Crucially, qualitative AI interpretations on unquantified discretionary charts MUST NOT invent arbitrary percentages like "78% confidence"—only qualitative evidence tiers apply unless calculated empirically from defined counts.',
    aliases: ['bayesian updating', 'beta binomial', 'brier score', 'calibration', 'confidence fabrication'],
    keywords: ['bayesian', 'beta', 'posterior', 'brier', 'calibration', 'small sample', 'confidence score'],
    formula: 'Posterior Beta(α + wins, β + losses); E[p] = (1+k)/(2+n); Brier = (1/M)Σ(p_i - y_i)^2',
    mevoImplementationNotes:
      'Implemented in `updateBayesianSkill` (`src/engine/quant/mathAndMl.ts`). MEVO’s Evidence Framework strictly bans fake numerical confidence scores in chat.',
    competingConventions:
      'Laplace smoothing uses `Beta(1,1)`; Jeffreys prior uses `Beta(0.5, 0.5)`.',
    commonMisinterpretations: [
      'Reporting a discretionary pattern judgment with a decorative numeric score like "82% probability" absent an empirical sample (`k / n`).',
    ],
    limitations: [
      'Conjugate Beta-Binomial updating assumes stationary trade independence unless decayed across shifting market regimes.',
    ],
    relatedEntryIds: ['strat-overfitting-p-hacking', 'quant-hypothesis-moments-fat-tails'],
    sourceIds: ['src_mevo_quant_strategy', 'src_nist_ai_rmf', 'src_cfa_curriculum'],
    lastUpdated: '2026-12-27',
  },
  {
    id: 'quant-nber-w7613-kernel',
    domain: 'quantitative_research',
    specialistRoles: ['quantitative_research_specialist'],
    title: 'NBER w7613 Nadaraya-Watson Gaussian Kernel Pattern Smoothing & Conditional Returns',
    summary:
      'Lo, Mamaysky & Wang (NBER w7613) formalize non-parametric kernel regression to extract swing extrema objectively and test whether conditional pattern returns differ statistically from unconditional drift.',
    conceptExplanation:
      'Discretionary pattern recognition suffers severe hindsight subjectivity because human eyes fit lines selectively after reversals happen. Nadaraya-Watson Gaussian kernel smoothing estimates local fair curves via weighted Gaussian proximity around each bar index, identifying objective local maxima/minima sequences (Head & Shoulders, Broadening, Triangle, Double Top/Bottom) and benchmarking forward conditional return quantiles against unconditional market distributions.',
    aliases: ['nber w7613', 'nadaraya watson', 'kernel smoothing', 'lo mamaysky wang', 'conditional return'],
    keywords: ['nber', 'w7613', 'nadaraya-watson', 'kernel', 'gaussian', 'conditional distribution', 'pattern'],
    formula: 'm_h(x) = Σ K((x - X_i)/h) Y_i / Σ K((x - X_i)/h), K(u) = (1/√2π)exp(-u²/2)',
    mevoImplementationNotes:
      'Implemented in `calcGaussianKernelSmooth` (`src/engine/quant/mathAndMl.ts`). IMPORTANT anti-repainting warning: two-sided kernel smoothing over the ENTIRE sample looks forward into future bars (`i+1..i+k`)—great for historical econometric morphology studies, NEVER use an unlagged full-sample smoother as a causal live entry trigger!',
    competingConventions:
      'Two-sided symmetric kernels (`w7613` empirical study) vs one-sided causal causal kernels (live signal generation).',
    commonMisinterpretations: [
      'Deploying a two-sided Nadaraya-Watson envelope in live trading bots and wondering why past signals repaint at the right edge.',
    ],
    limitations: [
      'Edge/boundary bias near the rightmost bars requires strict causal kernel variants or explicit causal disclaimer.',
    ],
    relatedEntryIds: ['pa-classical-patterns-failure-rates', 'strat-causal-execution-next-open'],
    sourceIds: ['src_nber_w7613', 'src_mevo_quant_strategy'],
    lastUpdated: '2026-12-27',
  },
];
