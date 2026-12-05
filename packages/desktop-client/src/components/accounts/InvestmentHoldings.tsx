import type { CSSProperties, ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { Button } from '@actual-app/components/button';
import {
  SvgCheveronDown,
  SvgCheveronRight,
} from '@actual-app/components/icons/v1';
import { styles } from '@actual-app/components/styles';
import { Text } from '@actual-app/components/text';
import { theme } from '@actual-app/components/theme';
import { View } from '@actual-app/components/view';
import type {
  AccountEntity,
  HoldingSummary,
} from '@actual-app/core/types/models';
import { useQuery } from '@tanstack/react-query';

import { FinancialText } from '#components/FinancialText';
import { PrivacyFilter } from '#components/PrivacyFilter';
import { useFormat } from '#hooks/useFormat';
import { useLocalPref } from '#hooks/useLocalPref';
import { investmentQueries, useUpdatePricesMutation } from '#investments';

type InvestmentHoldingsProps = {
  accountId: AccountEntity['id'];
};

function gainColor(value: number) {
  if (value > 0) {
    return theme.reportsNumberPositive;
  }
  return value < 0 ? theme.reportsNumberNegative : undefined;
}

function percent(part: number, whole: number) {
  return whole !== 0 ? (part / Math.abs(whole)) * 100 : 0;
}

export function InvestmentHoldings({ accountId }: InvestmentHoldingsProps) {
  const { t } = useTranslation();
  const format = useFormat();
  const [collapsedPref, setCollapsedPref] = useLocalPref(
    'investments.holdingsCollapsed',
  );
  const isCollapsed = collapsedPref === true;
  const { data, isLoading } = useQuery(investmentQueries.holdings(accountId));
  const updatePrices = useUpdatePricesMutation();
  const summary = data?.[0];

  if (isLoading || !summary) {
    return null;
  }

  const totalValue = summary.cash + summary.marketValue;
  const formatGain = (value: number) => (
    <FinancialText style={{ color: gainColor(value) }}>
      <PrivacyFilter>{format(value, 'financial-with-sign')}</PrivacyFilter>
    </FinancialText>
  );

  return (
    <View
      style={{
        margin: '0 10px 10px',
        borderRadius: 6,
        border: `1px solid ${theme.tableBorder}`,
        backgroundColor: theme.tableBackground,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 24,
          padding: '10px 12px',
          flexWrap: 'wrap',
        }}
      >
        <Button
          variant="bare"
          aria-label={isCollapsed ? t('Show holdings') : t('Hide holdings')}
          onPress={() => setCollapsedPref(!isCollapsed)}
        >
          {isCollapsed ? (
            <SvgCheveronRight width={12} height={12} />
          ) : (
            <SvgCheveronDown width={12} height={12} />
          )}
        </Button>
        <Stat label={t('Market value')}>
          <FinancialText style={{ fontWeight: 600 }}>
            <PrivacyFilter>{format(totalValue, 'financial')}</PrivacyFilter>
          </FinancialText>
        </Stat>
        <Stat label={t('Holdings')}>
          <FinancialText>
            <PrivacyFilter>
              {format(summary.marketValue, 'financial')}
            </PrivacyFilter>
          </FinancialText>
        </Stat>
        <Stat label={t('Cash')}>
          <FinancialText>
            <PrivacyFilter>{format(summary.cash, 'financial')}</PrivacyFilter>
          </FinancialText>
        </Stat>
        <Stat label={t('Unrealized gain')}>
          {formatGain(summary.unrealizedGain)}
          <Text style={{ color: theme.pageTextLight, marginLeft: 4 }}>
            ({percent(summary.unrealizedGain, summary.costBasis).toFixed(2)}%)
          </Text>
        </Stat>
        <Stat label={t('Day change')}>{formatGain(summary.dayChange)}</Stat>
        <Stat label={t('Realized gain')}>
          {formatGain(summary.realizedGain)}
        </Stat>
        <Stat label={t('Dividends')}>
          <FinancialText>
            <PrivacyFilter>
              {format(summary.dividends, 'financial')}
            </PrivacyFilter>
          </FinancialText>
        </Stat>
        <View style={{ flex: 1 }} />
        <Button
          variant="bare"
          isDisabled={updatePrices.isPending}
          onPress={() => updatePrices.mutate({ force: true })}
        >
          {updatePrices.isPending ? (
            <Trans>Updating prices…</Trans>
          ) : (
            <Trans>Update prices</Trans>
          )}
        </Button>
      </View>
      {!isCollapsed && summary.holdings.length > 0 && (
        <HoldingsTable
          holdings={summary.holdings}
          totalMarketValue={summary.marketValue}
        />
      )}
    </View>
  );
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View>
      <Text style={{ fontSize: 11, color: theme.pageTextLight }}>{label}</Text>
      <View style={{ flexDirection: 'row', alignItems: 'baseline' }}>
        {children}
      </View>
    </View>
  );
}

const cellStyle: CSSProperties = {
  padding: '5px 12px',
  textAlign: 'right',
  ...styles.tnum,
};

function HoldingsTable({
  holdings,
  totalMarketValue,
}: {
  holdings: HoldingSummary[];
  totalMarketValue: number;
}) {
  const { t } = useTranslation();
  const format = useFormat();
  const headers = [
    t('Security'),
    t('Units'),
    t('Avg. cost'),
    t('Price'),
    t('Market value'),
    t('Gain'),
    t('Weight'),
  ];

  return (
    <View style={{ overflowX: 'auto', maxHeight: 260, overflowY: 'auto' }}>
      <table style={{ width: '100%', borderCollapse: 'collapse' }}>
        <thead>
          <tr
            style={{
              color: theme.tableHeaderText,
              backgroundColor: theme.tableHeaderBackground,
              fontSize: 12,
            }}
          >
            {headers.map((header, idx) => (
              <th
                key={header}
                style={{
                  ...cellStyle,
                  fontWeight: 400,
                  textAlign: idx === 0 ? 'left' : 'right',
                }}
              >
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {holdings
            .filter(holding => holding.units > 0)
            .map(holding => (
              <tr
                key={holding.security_id}
                style={{ borderTop: `1px solid ${theme.tableBorder}` }}
              >
                <td style={{ ...cellStyle, textAlign: 'left' }}>
                  <Text style={{ fontWeight: 600 }}>{holding.symbol}</Text>
                  {holding.name && (
                    <Text
                      style={{
                        color: theme.pageTextLight,
                        marginLeft: 6,
                        fontSize: 12,
                      }}
                    >
                      {holding.name}
                    </Text>
                  )}
                </td>
                <td style={cellStyle}>
                  <PrivacyFilter>
                    {holding.units.toLocaleString(undefined, {
                      maximumFractionDigits: 8,
                    })}
                  </PrivacyFilter>
                </td>
                <td style={cellStyle}>
                  {format(holding.averageCost, 'financial')}
                </td>
                <td
                  style={cellStyle}
                  title={
                    holding.latestPriceDate
                      ? t('Price on {{date}}', {
                          date: holding.latestPriceDate,
                        })
                      : t('No price yet; valued at cost')
                  }
                >
                  {holding.latestPrice != null
                    ? holding.latestPrice.toLocaleString(undefined, {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 6,
                      })
                    : '—'}
                </td>
                <td style={cellStyle}>
                  <PrivacyFilter>
                    {format(holding.marketValue, 'financial')}
                  </PrivacyFilter>
                </td>
                <td
                  style={{
                    ...cellStyle,
                    color: gainColor(holding.unrealizedGain),
                  }}
                >
                  <PrivacyFilter>
                    {format(holding.unrealizedGain, 'financial-with-sign')}
                  </PrivacyFilter>{' '}
                  (
                  {percent(holding.unrealizedGain, holding.costBasis).toFixed(
                    1,
                  )}
                  %)
                </td>
                <td style={cellStyle}>
                  {percent(holding.marketValue, totalMarketValue).toFixed(1)}%
                </td>
              </tr>
            ))}
        </tbody>
      </table>
    </View>
  );
}
