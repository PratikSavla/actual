export type SecurityQuoteType =
  | 'equity'
  | 'etf'
  | 'mutualfund'
  | 'crypto'
  | 'currency'
  | 'index'
  | 'bond'
  | 'other';

// A built-in source of the sync server, "manual" for prices entered by
// hand, or "custom:<price source id>" for a source defined in the budget
export type SecurityPriceProvider =
  | 'yahoo'
  | 'nse'
  | 'manual'
  | CustomPriceProvider;
export type CustomPriceProvider = `custom:${string}`;

export type SecurityEntity = {
  id: string;
  symbol: string;
  name: string | null;
  exchange: string | null;
  quote_type: SecurityQuoteType | null;
  currency: string | null;
  provider: SecurityPriceProvider;
  provider_symbol: string | null;
  tombstone?: boolean;
};

export type SecurityPriceEntity = {
  id: string;
  security_id: SecurityEntity['id'];
  // YYYY-MM-DD
  date: string;
  close: number;
  source: SecurityPriceProvider;
  tombstone?: boolean;
};

export type SecuritySearchResult = {
  symbol: string;
  name: string | null;
  exchange: string | null;
  quote_type: SecurityQuoteType | null;
  provider: SecurityPriceProvider;
  currency?: string | null;
  // Short name of the price source, e.g. "NSE"
  source_name?: string;
  // An offer to use the typed symbol with a source that can't search
  is_suggestion?: boolean;
  // Set when the security already exists in this budget
  id?: SecurityEntity['id'];
};

export type InvestmentAction =
  | 'buy'
  | 'sell'
  | 'dividend'
  | 'interest'
  | 'fee'
  | 'split'
  | 'shares_in'
  | 'shares_out'
  | 'revaluation';

export type AccountKind = 'investment';

export type HoldingSummary = {
  security_id: SecurityEntity['id'];
  symbol: string;
  name: string | null;
  units: number;
  // Integer amounts (cents)
  costBasis: number;
  averageCost: number;
  realizedGain: number;
  dividends: number;
  latestPrice: number | null;
  latestPriceDate: string | null;
  previousPrice: number | null;
  marketValue: number;
  unrealizedGain: number;
  dayChange: number;
};

export type AccountHoldings = {
  accountId: string;
  // Integer amounts (cents)
  cash: number;
  marketValue: number;
  costBasis: number;
  unrealizedGain: number;
  realizedGain: number;
  dividends: number;
  dayChange: number;
  holdings: HoldingSummary[];
};
