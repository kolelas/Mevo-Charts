import { canDisplayToCustomers, INTERNAL_PROVIDER_REGISTRY } from './providerRegistry.ts';
import type { SharedMarketDataStore } from './store.ts';
import type {
  BackendTimeframe,
  CanonicalInstrument,
  InternalProviderId,
  SourceSelectionDecision,
} from './types.ts';

export interface AuthorizedBrokerContext {
  userId: string;
  brokerId: string;
  authorized: boolean;
  supportedCanonicalIds?: string[];
  label?: string;
}

export interface SourceSelectionRequest {
  instrument: CanonicalInstrument;
  timeframe: BackendTimeframe;
  store: SharedMarketDataStore;
  allowDemo?: boolean;
  /** Optional user-authorized broker context (future connectivity slot; never shared across users) */
  brokerContext?: AuthorizedBrokerContext | null;
}

function customerLabelForFreshness(
  freshness: SourceSelectionDecision['freshnessLabel'],
  isReferenceRateOnly?: boolean
): string {
  switch (freshness) {
    case 'live':
      return 'Live Market Data';
    case 'delayed':
      return 'Delayed Market Data';
    case 'end_of_day':
      return isReferenceRateOnly ? 'Daily Reference Rate' : 'End-of-Day Data';
    case 'reference_rate':
      return 'Daily Reference Rate';
    case 'demo':
      return 'Demo / Sample Data';
    case 'unavailable':
      return 'Unavailable';
  }
}

/**
 * Deterministic source-selection priority engine:
 * 1. User's selected authorized broker feed (strictly user-scoped, never shared)
 * 2. MEVO Market Data (central shared backend store — single provider per returned series)
 * 3. Clearly labelled Demo / Sample data (ONLY when allowDemo=true)
 * 4. Honest Unavailable state
 */
export async function selectDataSource(req: SourceSelectionRequest): Promise<SourceSelectionDecision> {
  const { instrument, timeframe, store, allowDemo = false, brokerContext } = req;

  // Priority 1: Authorized connected broker (future integration slot)
  if (
    brokerContext &&
    brokerContext.authorized &&
    brokerContext.userId.trim().length > 0 &&
    (!brokerContext.supportedCanonicalIds ||
      brokerContext.supportedCanonicalIds.includes(instrument.canonicalId))
  ) {
    return {
      sourceTier: 'broker',
      selectedProviderId: null,
      brokerId: brokerContext.brokerId,
      freshnessLabel: 'live',
      priceKind: instrument.priceKind,
      customerLabel: brokerContext.label ? `Broker: ${brokerContext.label}` : 'Connected Broker Feed',
      customerNote: null,
      internalReason: `User ${brokerContext.userId} selected authorized broker ${brokerContext.brokerId}`,
    };
  }

  // Priority 2: MEVO Market Data (check primary first, then ordered fallbacks — never mix bars!)
  const candidateProviders: InternalProviderId[] = [
    instrument.primaryProviderId,
    ...instrument.fallbackProviderIds,
  ];
  const seen = new Set<InternalProviderId>();

  for (const providerId of candidateProviders) {
    if (seen.has(providerId)) continue;
    seen.add(providerId);

    const reg = INTERNAL_PROVIDER_REGISTRY[providerId];
    if (!reg || !canDisplayToCustomers(providerId)) continue;

    // Crypto live streams are served via existing Binance proxy pipeline
    if (instrument.assetClass === 'crypto' && providerId.startsWith('binance-')) {
      return {
        sourceTier: 'mevo_market_data',
        selectedProviderId: providerId,
        brokerId: null,
        freshnessLabel: 'live',
        priceKind: 'trade',
        customerLabel: 'Live Market Data',
        customerNote: null,
        internalReason: `Routed to existing ${providerId} feed.`,
      };
    }

    const stored = await store.queryBars({
      canonicalId: instrument.canonicalId,
      timeframe,
      providerId,
      limit: 1,
    });

    if (stored.length > 0) {
      const sampleBar = stored[stored.length - 1];
      const isRef = sampleBar.priceKind === 'central_bank_reference';
      const freshness = isRef
        ? 'reference_rate'
        : reg.dataCadence === 'realtime'
          ? 'live'
          : reg.dataCadence === 'delayed'
            ? 'delayed'
            : 'end_of_day';
      return {
        sourceTier: 'mevo_market_data',
        selectedProviderId: providerId,
        brokerId: null,
        freshnessLabel: freshness,
        priceKind: sampleBar.priceKind,
        customerLabel: customerLabelForFreshness(freshness, isRef),
        customerNote: isRef
          ? 'Daily central-bank reference rate — not live intraday bid/ask market pricing.'
          : null,
        internalReason: `Selected single-provider stored series from ${providerId}.`,
      };
    }
  }

  // Priority 3: Explicitly requested Demo / Sample fallback
  if (allowDemo) {
    return {
      sourceTier: 'demo_sample',
      selectedProviderId: 'mevo-synthetic-demo',
      brokerId: null,
      freshnessLabel: 'demo',
      priceKind: 'synthetic_demo',
      customerLabel: 'Demo / Sample Data',
      customerNote:
        'Showing simulated sample data because live or historical market data is not yet available for this instrument and timeframe.',
      internalReason: `Fallback to demo sample for ${instrument.canonicalId} (${timeframe}).`,
    };
  }

  // Priority 4: Honest Unavailable state
  return {
    sourceTier: 'unavailable',
    selectedProviderId: null,
    brokerId: null,
    freshnessLabel: 'unavailable',
    priceKind: null,
    customerLabel: 'Unavailable',
    customerNote: instrument.isReferenceRateOnly
      ? 'Daily reference-rate data is currently only available on 1d timeframe. Intraday FX requires a live feed or connected broker.'
      : `Real ${instrument.exchangeLabel} market data is not yet available on ${timeframe}. Enable Sample Data to preview or connect a supported broker when available.`,
    internalReason: `No stored series found for ${instrument.canonicalId} (${timeframe}) across candidates [${candidateProviders.join(', ')}].`,
  };
}
