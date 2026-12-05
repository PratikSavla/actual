// A source of security search results and daily closing prices.

export type SecuritySearchHit = {
  symbol: string;
  name: string | null;
  exchange: string | null;
  // Provider's own type label, e.g. "EQUITY" or "ETF"
  quote_type: string | null;
  currency: string | null;
};

export type PriceHistory = {
  symbol: string;
  currency: string | null;
  // Closing prices, one per trading day, dates as YYYY-MM-DD
  prices: Array<{ date: string; close: number }>;
};

export type PriceProvider = {
  name: string;
  search(query: string): Promise<SecuritySearchHit[]>;
  history(symbol: string, from: string, to: string): Promise<PriceHistory>;
};

export class PriceProviderError extends Error {
  status: number | undefined;

  constructor(message: string, status?: number) {
    super(message);
    this.name = 'PriceProviderError';
    this.status = status;
  }
}
