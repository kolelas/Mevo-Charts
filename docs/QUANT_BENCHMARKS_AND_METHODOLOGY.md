# MEVO Charts — Quantitative Architecture, Learning Curriculum Mapping & Reference Benchmarks

This document records the authoritative mathematical specifications, institutional data-integrity standards, curriculum mapping, and deterministic verification benchmarks implemented inside MEVO Charts.

---

## 1. Required Learning Resource Integration Matrix

| # | Authoritative Source | Concepts Incorporated | Codebase Implementation |
|---|---|---|---|
| 1 | **TradingView Pine Script Execution Model** | Bar-close locking (`isClosed` / `k.x`), strict causal indexing (no `bar[t+k]`), non-repainting multi-timeframe & strategy signals | `src/engine/quant/strategyResearch.ts` (`verifyNoRepainting`), `src/engine/indicators.ts` (`IND_CATALOG` 10-field `spec`) |
| 2 | **TradingView Lightweight Charts Scaling** | Separation of logical bar indices (`viewStart` / `viewCount`) from sparse UTC timestamp axis, zoom/pan anchoring, high-DPI canvas transforms | `src/components/ChartPane.tsx`, `src/engine/timeframes.ts` |
| 3 | **CME Group Technical Analysis & Market Profile** | 30-minute Time Price Opportunity (TPO) brackets, Initial Balance (IBH/IBL), Range Extension, Single Prints, Auction Market Theory balance vs trend states | `src/engine/indicators.ts` (`calcTpoMarketProfile`) |
| 4 | **Databento Market Data Schemas & Provenance** | Schema normalization (`OHLCV-1s/1m/1h/1d`), unambiguous volume classification (actual base/contract vs synthetic vs unavailable L2 MBP-10/MBO), UTC timestamp fidelity | `src/engine/quant/marketIntelligence.ts` (`auditMarketDataIntegrity`), `src/engine/marketData.ts` |
| 5 | **QuantConnect LEAN Reality Modeling** | Next-bar-open execution, realistic two-sided fee + slippage + spread bps friction, Walk-Forward Optimization, parameter-cliff sweep diagnostics | `src/engine/quant/strategyResearch.ts` (`runWalkForwardResearchBacktest`, `parameterSweep`, `regimeComparison`) |
| 6 | **Scikit-learn `TimeSeriesSplit`** | Strictly chronological expanding train / test folds with zero look-ahead leakage and regime-split OOS validation | `src/engine/quant/strategyResearch.ts` (`walkForwardWindows`) |
| 7 | **NBER Working Paper 7613 (Lo, Mamaysky & Wang)** | Nadaraya-Watson Gaussian kernel smoothing (`calcGaussianKernelSmooth`) and algorithmic extremum recognition (H&S, Inv H&S, Double Top/Bottom, Triangle) | `src/engine/quant/mathAndMl.ts` (`calcGaussianKernelSmooth`, `detectKernelPatterns`) |
| 8 | **NIST AI Risk Management Framework 1.0** | Govern / Map / Measure / Manage lifecycle, provenance honesty, empirical calibration (Brier score), refusal to fabricate missing data or certainty claims | `server/quantKnowledge.ts` (`QUANT_SPECIALIST_SYSTEM_PROMPT`), `src/engine/quant/agents.ts` |
| 9 | **MetaQuotes MQL5 Rates & Timeframe Sync** | Explicit `real_volume` vs `tick_volume` separation, synchronized rate access, and deterministic higher-timeframe aggregation | `src/engine/timeframes.ts`, `src/engine/quant/marketIntelligence.ts` |
| 10 | **Binance Public Market Data Spec** | Vision bulk ZIP/CSV archives (13-digit ms & 16-digit µs spot normalization + CRC32), REST backfill with 429/418 backoff, WebSocket kline stream & snapshot dedup | `server/binance.ts`, `src/engine/marketData.ts` |

---

## 2. Canonical 12-Bar Deterministic Reference Benchmark Dataset

All numeric indicators in MEVO Charts are verified against the deterministic 12-bar hourly OHLCV sequence below (`2025-01-02T00:00:00Z` through `2025-01-03T01:00:00Z`, crossing one `00:00 UTC` session reset boundary between bar `#9` and bar `#10`):

| Bar | UTC Timestamp | Open | High | Low | Close | Volume |
|---|---|---|---|---|---|---|
| 0 | `2025-01-02T00:00:00Z` | 99 | 101 | 98 | 100 | 10 |
| 1 | `2025-01-02T01:00:00Z` | 100 | 103 | 99 | 102 | 20 |
| 2 | `2025-01-02T02:00:00Z` | 102 | 105 | 101 | 104 | 30 |
| 3 | `2025-01-02T03:00:00Z` | 104 | 105 | 102 | 103 | 15 |
| 4 | `2025-01-02T04:00:00Z` | 103 | 106 | 102 | 105 | 25 |
| 5 | `2025-01-02T05:00:00Z` | 105 | 108 | 104 | 107 | 35 |
| 6 | `2025-01-02T06:00:00Z` | 107 | 108 | 105 | 106 | 20 |
| 7 | `2025-01-02T07:00:00Z` | 106 | 109 | 105 | 108 | 30 |
| 8 | `2025-01-02T08:00:00Z` | 108 | 111 | 107 | 110 | 40 |
| 9 | `2025-01-02T09:00:00Z` | 110 | 111 | 108 | 109 | 25 |
| 10 | `2025-01-03T00:00:00Z` | 109 | 112 | 108 | 111 | 50 |
| 11 | `2025-01-03T01:00:00Z` | 111 | 114 | 110 | 113 | 60 |

### Exact Analytical Reference Outputs (Tolerance `< 1e-9`)

1. **`SMA(3)`**:
   - Bar 0–1: `null`
   - Bar 2: `(100 + 102 + 104) / 3 = 102`
   - Bar 3: `(102 + 104 + 103) / 3 = 103`
   - Bar 4: `(104 + 103 + 105) / 3 = 104`
   - Bar 11: `(109 + 111 + 113) / 3 = 111`

2. **`EMA(3)`** ($\alpha = 2 / (3 + 1) = 0.5$, SMA-seeded at bar 2):
   - Bar 2: `102`
   - Bar 3: `102.5`
   - Bar 4: `103.75`
   - Bar 5: `105.375`
   - Bar 11: `111.427734375`

3. **Wilder `ATR(3)`**:
   - Bar 0 TR = `3`, Bar 1 TR = `4`, Bar 2 TR = `4` → `ATR[2] = 11 / 3` (`3.6666666666666665`)
   - Bar 3 TR = `3` → `ATR[3] = ((11 / 3) * 2 + 3) / 3 = 31 / 9` (`3.4444444444444446`)
   - Bar 4 TR = `4` → `ATR[4] = ((31 / 9) * 2 + 4) / 3 = 98 / 27` (`3.6296296296296298`)

4. **UTC Session `VWAP` Reset Verification**:
   - Bar 10 (`2025-01-03T00:00:00Z`) resets cumulative sums at UTC midnight:
     `VWAP[10] = TP[10] = (112 + 108 + 111) / 3 = 331 / 3` (`110.33333333333333`)
   - Bar 11 (`2025-01-03T01:00:00Z`):
     `VWAP[11] = ((331 / 3) * 50 + (337 / 3) * 60) / 110 = 3677 / 33` (`111.42424242424242`)

---

## 3. Large-Dataset Scaling & Anti-Repainting Guarantees

- **10,000-bar computational stability**: Core indicators (`calcEMA`, `calcATR`, `calcSessionVWAP`, `calcVolumeProfile`, `calcTpoMarketProfile`, `analyzeMarketStructure`, and `computeQuantStats`) execute over 10,000 bars cleanly with finite outputs and bounded tail windowing on kernel/clustering passes.
- **Anti-Repainting invariant**: Truncating the rightmost $k$ bars leaves all causal indicator values at indices $< N - k$ bit-for-bit identical within $10^{-10}$.
