import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { Button } from '@actual-app/components/button';
import { Input } from '@actual-app/components/input';
import { Text } from '@actual-app/components/text';
import { theme } from '@actual-app/components/theme';
import { View } from '@actual-app/components/view';
import type { SecurityEntity } from '@actual-app/core/types/models';
import { useQuery } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import { useRechartsAnimation } from '#components/reports/chart-theme';
import { Container } from '#components/reports/Container';
import {
  investmentQueries,
  useDeleteSecurityPriceMutation,
  useSetSecurityPriceMutation,
  useUpdatePricesMutation,
  useUpdateSecurityMutation,
} from '#investments';

import { ManualPriceForm } from './ManualPriceForm';

const RECENT_PRICES_SHOWN = 15;

function formatPrice(value: number) {
  return value.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 6,
  });
}

export function SecurityDetails({ security }: { security: SecurityEntity }) {
  const { t } = useTranslation();
  const { data: prices = [] } = useQuery(
    investmentQueries.securityPrices(security.id),
  );
  const setPrice = useSetSecurityPriceMutation();
  const deletePrice = useDeleteSecurityPriceMutation();
  const updateSecurity = useUpdateSecurityMutation();
  const updatePrices = useUpdatePricesMutation();
  const animation = useRechartsAnimation();
  const [providerSymbol, setProviderSymbol] = useState(
    security.provider_symbol ?? security.symbol,
  );

  const isProviderBacked = security.provider !== 'manual';
  const chartData = prices.map(price => ({ x: price.date, y: price.close }));

  return (
    <View style={{ flex: 1, minWidth: 0, gap: 15 }}>
      <View>
        <Text style={{ fontSize: 20, fontWeight: 600 }}>{security.symbol}</Text>
        <Text style={{ color: theme.pageTextLight }}>
          {[security.name, security.exchange, security.currency]
            .filter(Boolean)
            .join(' · ')}
        </Text>
      </View>

      {chartData.length > 1 ? (
        <Container style={{ height: 220 }}>
          {(width, height) => (
            <AreaChart
              responsive
              width={width}
              height={height}
              data={chartData}
              margin={{ top: 5, right: 5, left: 10, bottom: 0 }}
            >
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="x"
                tick={{ fill: theme.pageText }}
                tickLine={{ stroke: theme.pageText }}
                minTickGap={40}
              />
              <YAxis
                domain={['auto', 'auto']}
                tickFormatter={formatPrice}
                tick={{ fill: theme.pageText }}
                tickLine={{ stroke: theme.pageText }}
              />
              <Tooltip
                formatter={(value: unknown) => formatPrice(Number(value))}
                contentStyle={{
                  backgroundColor: theme.menuBackground,
                  color: theme.menuItemText,
                  border: `1px solid ${theme.menuBorder}`,
                }}
              />
              <Area
                type="monotone"
                dataKey="y"
                name={t('Close')}
                stroke={theme.chartQual1}
                fill={theme.chartQual1}
                fillOpacity={0.15}
                {...animation}
              />
            </AreaChart>
          )}
        </Container>
      ) : (
        <Text style={{ color: theme.pageTextLight }}>
          <Trans>No price history yet.</Trans>
        </Text>
      )}

      {isProviderBacked && (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <Text>
            <Trans>Price lookup symbol</Trans>
          </Text>
          <Input
            value={providerSymbol}
            aria-label={t('Price lookup symbol')}
            onChangeValue={setProviderSymbol}
            style={{ width: 140 }}
          />
          <Button
            isDisabled={
              providerSymbol.trim() === '' ||
              providerSymbol === (security.provider_symbol ?? security.symbol)
            }
            onPress={() =>
              updateSecurity.mutate({
                id: security.id,
                provider_symbol: providerSymbol.trim().toUpperCase(),
              })
            }
          >
            <Trans>Save</Trans>
          </Button>
          <Button
            variant="bare"
            isDisabled={updatePrices.isPending}
            onPress={() =>
              updatePrices.mutate({ securityIds: [security.id], force: true })
            }
          >
            <Trans>Refresh prices</Trans>
          </Button>
        </View>
      )}

      <View style={{ gap: 6 }}>
        <Text style={{ fontWeight: 600 }}>
          <Trans>Add or correct a price</Trans>
        </Text>
        <ManualPriceForm
          onSubmit={(date, close) =>
            setPrice.mutate({ securityId: security.id, date, close })
          }
        />
        <Text style={{ fontSize: 11, color: theme.pageTextLight }}>
          <Trans>
            Prices you enter are kept even when prices are downloaded.
          </Trans>
        </Text>
      </View>

      <View style={{ gap: 2 }}>
        <Text style={{ fontWeight: 600 }}>
          <Trans>Recent prices</Trans>
        </Text>
        {prices
          .slice(-RECENT_PRICES_SHOWN)
          .reverse()
          .map(price => (
            <View
              key={price.id}
              style={{
                flexDirection: 'row',
                gap: 15,
                alignItems: 'center',
                borderBottom: `1px solid ${theme.tableBorder}`,
                padding: '3px 0',
              }}
            >
              <Text style={{ width: 100 }}>{price.date}</Text>
              <Text style={{ width: 120, textAlign: 'right' }}>
                {formatPrice(price.close)}
              </Text>
              <Text style={{ width: 70, color: theme.pageTextLight }}>
                {price.source === 'manual' ? t('Manual') : t('Downloaded')}
              </Text>
              <Button
                variant="bare"
                aria-label={t('Delete price')}
                onPress={() => deletePrice.mutate(price.id)}
              >
                ×
              </Button>
            </View>
          ))}
      </View>
    </View>
  );
}
