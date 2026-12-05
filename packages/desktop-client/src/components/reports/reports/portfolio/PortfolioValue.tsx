import { useState } from 'react';
import type { ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { useParams } from 'react-router';

import { Button } from '@actual-app/components/button';
import { useResponsive } from '@actual-app/components/hooks/useResponsive';
import { Paragraph } from '@actual-app/components/paragraph';
import { Select } from '@actual-app/components/select';
import { theme } from '@actual-app/components/theme';
import { View } from '@actual-app/components/view';
import type {
  PortfolioValueRange,
  PortfolioValueWidget,
} from '@actual-app/core/types/models';
import { useQuery } from '@tanstack/react-query';

import { EditablePageHeaderTitle } from '#components/EditablePageHeaderTitle';
import { FinancialText } from '#components/FinancialText';
import { MobileBackButton } from '#components/mobile/MobileBackButton';
import { MobilePageHeader, Page, PageHeader } from '#components/Page';
import { PrivacyFilter } from '#components/PrivacyFilter';
import { PortfolioValueGraph } from '#components/reports/graphs/PortfolioValueGraph';
import type { PortfolioGraphMode } from '#components/reports/graphs/PortfolioValueGraph';
import { LoadingIndicator } from '#components/reports/LoadingIndicator';
import { useAccounts } from '#hooks/useAccounts';
import { useDashboardWidget } from '#hooks/useDashboardWidget';
import { useFormat } from '#hooks/useFormat';
import { useNavigate } from '#hooks/useNavigate';
import { investmentQueries } from '#investments';
import { addNotification } from '#notifications/notificationsSlice';
import { useDispatch } from '#redux';
import { useUpdateDashboardWidgetMutation } from '#reports/mutations';

import { getPortfolioRange, PORTFOLIO_RANGES } from './portfolioRange';

const ALL_ACCOUNTS = '';

export function PortfolioValue() {
  const params = useParams();
  const { data: widget, isLoading } = useDashboardWidget<PortfolioValueWidget>({
    id: params.id,
    type: 'portfolio-value-card',
  });

  if (isLoading) {
    return <LoadingIndicator />;
  }
  return <PortfolioValueInner widget={widget} />;
}

function PortfolioValueInner({ widget }: { widget?: PortfolioValueWidget }) {
  const { t } = useTranslation();
  const dispatch = useDispatch();
  const navigate = useNavigate();
  const { isNarrowWidth } = useResponsive();
  const updateWidget = useUpdateDashboardWidgetMutation();
  const { data: accounts = [] } = useAccounts();

  const [range, setRange] = useState<PortfolioValueRange>(
    widget?.meta?.range ?? '1Y',
  );
  const [mode, setMode] = useState<PortfolioGraphMode>(
    widget?.meta?.mode ?? 'total',
  );
  const [accountId, setAccountId] = useState(
    widget?.meta?.accountIds?.[0] ?? ALL_ACCOUNTS,
  );
  const accountIds = accountId === ALL_ACCOUNTS ? undefined : [accountId];

  const { start, end, interval } = getPortfolioRange(range);
  const { data } = useQuery(
    investmentQueries.portfolioHistory({ start, end, interval, accountIds }),
  );

  const investmentAccounts = accounts.filter(
    account => account.account_kind === 'investment' && !account.closed,
  );
  const title = widget?.meta?.name || t('Portfolio value');

  async function saveMeta(meta: NonNullable<PortfolioValueWidget['meta']>) {
    if (!widget) {
      throw new Error('No widget that could be saved.');
    }
    await updateWidget.mutateAsync({
      widget: { id: widget.id, meta: { ...(widget.meta ?? {}), ...meta } },
    });
  }

  async function onSaveWidget() {
    await saveMeta({ range, mode, accountIds });
    dispatch(
      addNotification({
        notification: {
          type: 'message',
          message: t('Dashboard widget successfully saved.'),
        },
      }),
    );
  }

  const first = data?.points[0];
  const latest = data?.points.at(-1);

  return (
    <Page
      header={
        isNarrowWidth ? (
          <MobilePageHeader
            title={title}
            leftContent={
              <MobileBackButton onPress={() => navigate('/reports')} />
            }
          />
        ) : (
          <PageHeader
            title={
              widget ? (
                <EditablePageHeaderTitle
                  title={title}
                  onSave={name =>
                    saveMeta({ name: name || t('Portfolio value') })
                  }
                />
              ) : (
                title
              )
            }
          />
        )
      }
      padding={0}
    >
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 10,
          padding: 20,
          paddingTop: 0,
        }}
      >
        <View style={{ flexDirection: 'row', gap: 4 }}>
          {PORTFOLIO_RANGES.map(option => (
            <Button
              key={option}
              variant={option === range ? 'primary' : 'normal'}
              onPress={() => setRange(option)}
            >
              {option === 'ALL' ? t('All') : option}
            </Button>
          ))}
        </View>
        <Select
          value={mode}
          onChange={setMode}
          options={[
            ['total', t('Total value')],
            ['securities', t('By security')],
          ]}
        />
        <Select
          value={accountId}
          onChange={setAccountId}
          options={[
            [ALL_ACCOUNTS, t('All investment accounts')],
            ...investmentAccounts.map(
              account => [account.id, account.name] as const,
            ),
          ]}
        />
        <View style={{ flex: 1 }} />
        {widget && (
          <Button variant="primary" onPress={onSaveWidget}>
            <Trans>Save widget</Trans>
          </Button>
        )}
      </View>

      <View
        style={{
          backgroundColor: theme.tableBackground,
          padding: 20,
          flex: '1 0 auto',
          overflowY: 'auto',
        }}
      >
        {!data ? (
          <LoadingIndicator />
        ) : (
          <>
            {latest && first && (
              <View style={{ flexDirection: 'row', gap: 30, flexWrap: 'wrap' }}>
                <Stat label={t('Total value')} value={latest.total} />
                <Stat label={t('Net invested')} value={latest.netInvested} />
                <Stat label={t('Total gain')} value={latest.gain} withSign />
                <Stat
                  label={t('Change in range')}
                  value={latest.total - first.total}
                  withSign
                />
                <Stat
                  label={t('Gain in range')}
                  value={latest.gain - first.gain}
                  withSign
                />
              </View>
            )}
            {data.points.length > 1 ? (
              <PortfolioValueGraph
                history={data}
                interval={interval}
                mode={mode}
                style={{ flexGrow: 1, minHeight: 300 }}
              />
            ) : (
              <Paragraph style={{ marginTop: 20 }}>
                <Trans>
                  No investment history yet. Add trades to an investment account
                  to see its value here.
                </Trans>
              </Paragraph>
            )}
            <View style={{ marginTop: 30, userSelect: 'none' }}>
              <Paragraph>
                <Trans>
                  The shaded area is what your investment accounts are worth:
                  holdings at the closing price of each day, plus cash. The
                  dashed line is the money you moved into the accounts, less
                  what you took out. The gap between them is your gain,
                  including dividends and interest.
                </Trans>
              </Paragraph>
            </View>
          </>
        )}
      </View>
    </Page>
  );
}

type StatProps = { label: string; value: number; withSign?: boolean };

function Stat({ label, value, withSign = false }: StatProps): ReactNode {
  const format = useFormat();
  return (
    <View>
      <View style={{ fontSize: 12, color: theme.pageTextSubdued }}>
        {label}
      </View>
      <View
        style={{
          fontSize: 18,
          fontWeight: 500,
          color: withSign
            ? value < 0
              ? theme.reportsNumberNegative
              : theme.reportsNumberPositive
            : undefined,
        }}
      >
        <PrivacyFilter>
          <FinancialText>
            {format(value, withSign ? 'financial-with-sign' : 'financial')}
          </FinancialText>
        </PrivacyFilter>
      </View>
    </View>
  );
}
