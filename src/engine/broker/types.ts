import type { Bar, MarketType, Timeframe } from '../../types/mevo';

export type BrokerAuthMode = 'oauth2' | 'api_token_read_only' | 'sso_delegated';

export type BrokerConnectionState =
  | 'not_connected'
  | 'pending_authorization'
  | 'authorized'
  | 'expired'
  | 'revoked'
  | 'unavailable';

export type BrokerDataEntitlement =
  | 'realtime_quotes'
  | 'delayed_quotes'
  | 'historical_ohlcv'
  | 'bid_ask_spreads'
  | 'order_book_l2'
  | 'account_read_only';

export type UserDataIsolationScope = {
  userId: string;
  brokerId: string;
  /** True strictly guarantees this feed is never cached or redistributed to other users */
  privateToUser: true;
  /** Optional expiresAt UTC ms for delegated authorization session */
  expiresAtMs?: number;
};

export interface BrokerInstrumentMapping {
  canonicalId: string;
  brokerSymbol: string;
  exchange: string;
  assetClass: 'crypto' | 'forex' | 'equity' | 'etf' | 'index' | 'commodity';
  pricePrecision: number;
  currency: string;
}

export interface PerUserSourcePreference {
  userId: string;
  /** Ordered preference; defaults strictly to MEVO Market Data when no broker is authorized */
  preferAuthorizedBroker: boolean;
  preferredBrokerId: string | null;
  fallbackToMevoMarketData: boolean;
  allowSampleDataWhenUnavailable: boolean;
}

export interface BrokerConnectionReadiness {
  brokerId: string;
  displayName: string;
  authMode: BrokerAuthMode;
  supportedAssetClasses: Array<'crypto' | 'forex' | 'equity' | 'etf' | 'index' | 'commodity'>;
  entitlements: BrokerDataEntitlement[];
  status: BrokerConnectionState;
  /** Always false in Batch 3.3 — no live trading or broker password collection */
  supportsOrderExecution: false;
  note: string;
}

/**
 * Provider-neutral future broker connector contract.
 * Implementations MUST use delegated authorization (e.g. OAuth2) rather than collecting raw passwords,
 * and MUST enforce per-user data isolation (`scope.privateToUser === true`).
 */
export interface BrokerConnectorInterface {
  readonly descriptor: BrokerConnectionReadiness;
  getAuthorizationState(scope: UserDataIsolationScope): Promise<BrokerConnectionState>;
  resolveInstrumentMapping(
    canonicalId: string,
    scope: UserDataIsolationScope
  ): Promise<BrokerInstrumentMapping | null>;
  fetchHistoricalBars(params: {
    canonicalId: string;
    marketType: MarketType;
    timeframe: Timeframe;
    fromTs?: number;
    toTs?: number;
    limit?: number;
    scope: UserDataIsolationScope;
  }): Promise<Bar[]>;
  revokeAuthorization(scope: UserDataIsolationScope): Promise<void>;
}
