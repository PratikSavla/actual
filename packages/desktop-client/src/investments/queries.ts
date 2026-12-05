import { send } from '@actual-app/core/platform/client/connection';
import type { PortfolioInterval } from '@actual-app/core/server/investments/portfolio';
import type {
  AccountHoldings,
  BuiltInPriceSource,
  PriceSourceEntity,
  SecurityEntity,
  SecurityPriceEntity,
} from '@actual-app/core/types/models';
import { queryOptions } from '@tanstack/react-query';

export const investmentQueries = {
  all: () => ['investments'],
  securities: () => [...investmentQueries.all(), 'securities'],
  // Everything derived from transactions or prices
  valuations: () => [...investmentQueries.all(), 'valuations'],
  priceSources: () => [...investmentQueries.all(), 'price-sources'],

  customPriceSources: () =>
    queryOptions<PriceSourceEntity[]>({
      queryKey: [...investmentQueries.priceSources(), 'custom'],
      queryFn: () => send('price-sources-get'),
      placeholderData: [],
      // Invalidated by sync events
      staleTime: Infinity,
    }),

  builtInPriceSources: () =>
    queryOptions<BuiltInPriceSource[]>({
      queryKey: [...investmentQueries.priceSources(), 'built-in'],
      queryFn: () => send('price-sources-built-in'),
      staleTime: 10 * 60 * 1000,
    }),

  securityList: () =>
    queryOptions<SecurityEntity[]>({
      queryKey: [...investmentQueries.securities(), 'list'],
      queryFn: () => send('securities-get'),
      placeholderData: [],
      // Invalidated by sync events
      staleTime: Infinity,
    }),

  securityPrices: (id: SecurityEntity['id']) =>
    queryOptions<SecurityPriceEntity[]>({
      queryKey: [...investmentQueries.valuations(), 'prices', id],
      queryFn: () => send('security-prices-get', { id }),
      staleTime: Infinity,
    }),

  holdings: (accountId?: string) =>
    queryOptions<AccountHoldings[]>({
      queryKey: [...investmentQueries.valuations(), 'holdings', accountId],
      queryFn: () => send('investments-get-holdings', { accountId }),
      staleTime: Infinity,
    }),

  portfolioHistory: (params: {
    start: string;
    end: string;
    accountIds?: string[];
    interval: PortfolioInterval;
  }) =>
    queryOptions({
      queryKey: [...investmentQueries.valuations(), 'history', params],
      queryFn: () => send('investments-get-portfolio-history', params),
      staleTime: Infinity,
    }),

  priceServerAvailable: () =>
    queryOptions<boolean>({
      queryKey: [...investmentQueries.all(), 'price-server'],
      queryFn: () => send('investments-price-server-available'),
      staleTime: 60 * 1000,
    }),
};
