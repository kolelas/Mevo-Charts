import type {
  BrokerConnectionReadiness,
  BrokerConnectorInterface,
  PerUserSourcePreference,
} from './types';

/**
 * Prepared future broker integration registry.
 * Honestly reports zero active broker connections — MEVO Market Data is the default platform source.
 */
class FutureBrokerRegistry {
  private readonly connectors = new Map<string, BrokerConnectorInterface>();

  register(connector: BrokerConnectorInterface): void {
    this.connectors.set(connector.descriptor.brokerId, connector);
  }

  get(brokerId: string): BrokerConnectorInterface | undefined {
    return this.connectors.get(brokerId);
  }

  listReadiness(): BrokerConnectionReadiness[] {
    if (this.connectors.size === 0) {
      return [];
    }
    return Array.from(this.connectors.values()).map((c) => ({ ...c.descriptor }));
  }

  getDefaultSourcePreference(userId = 'local-user'): PerUserSourcePreference {
    return {
      userId,
      preferAuthorizedBroker: true,
      preferredBrokerId: null,
      fallbackToMevoMarketData: true,
      allowSampleDataWhenUnavailable: false,
    };
  }
}

export const brokerRegistry = new FutureBrokerRegistry();
