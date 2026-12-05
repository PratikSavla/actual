import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { Block } from '@actual-app/components/block';
import { useResponsive } from '@actual-app/components/hooks/useResponsive';
import { styles } from '@actual-app/components/styles';
import { theme } from '@actual-app/components/theme';
import { View } from '@actual-app/components/view';
import type { PortfolioValueWidget } from '@actual-app/core/types/models';
import { useQuery } from '@tanstack/react-query';

import { FinancialText } from '#components/FinancialText';
import { PrivacyFilter } from '#components/PrivacyFilter';
import { PortfolioValueGraph } from '#components/reports/graphs/PortfolioValueGraph';
import { LoadingIndicator } from '#components/reports/LoadingIndicator';
import { ReportCard } from '#components/reports/ReportCard';
import { ReportCardName } from '#components/reports/ReportCardName';
import { useFormat } from '#hooks/useFormat';
import { investmentQueries } from '#investments';

import { getPortfolioRange } from './portfolioRange';

type PortfolioValueCardProps = {
  widgetId: string;
  isEditing?: boolean;
  meta?: PortfolioValueWidget['meta'];
  onMetaChange: (newMeta: PortfolioValueWidget['meta']) => void;
};

export function PortfolioValueCard({
  widgetId,
  isEditing,
  meta = {},
  onMetaChange,
}: PortfolioValueCardProps) {
  const { t } = useTranslation();
  const format = useFormat();
  const { isNarrowWidth } = useResponsive();
  const [nameMenuOpen, setNameMenuOpen] = useState(false);
  const [isCardHovered, setIsCardHovered] = useState(false);

  const range = meta?.range ?? '1Y';
  const { start, end, interval } = getPortfolioRange(range);
  const { data } = useQuery(
    investmentQueries.portfolioHistory({
      start,
      end,
      interval,
      accountIds: meta?.accountIds,
    }),
  );
  const latest = data?.points.at(-1);

  return (
    <ReportCard
      widgetId={widgetId}
      isEditing={isEditing}
      disableClick={nameMenuOpen}
      to={`/reports/portfolio-value/${widgetId}`}
      onRename={() => setNameMenuOpen(true)}
    >
      <View
        style={{ flex: 1 }}
        onPointerEnter={() => setIsCardHovered(true)}
        onPointerLeave={() => setIsCardHovered(false)}
      >
        <View style={{ flexDirection: 'row', padding: 20 }}>
          <View style={{ flex: 1 }}>
            <ReportCardName
              name={meta?.name || t('Portfolio value')}
              isEditing={nameMenuOpen}
              onChange={newName => {
                onMetaChange({ ...meta, name: newName });
                setNameMenuOpen(false);
              }}
              onClose={() => setNameMenuOpen(false)}
            />
            <Block style={{ color: theme.pageTextSubdued, fontSize: 12 }}>
              {range}
            </Block>
          </View>
          {latest && (
            <View style={{ textAlign: 'right' }}>
              <Block
                style={{
                  ...styles.largeText,
                  fontWeight: 500,
                  marginBottom: 5,
                }}
              >
                <PrivacyFilter activationFilters={[!isCardHovered]}>
                  <FinancialText>
                    {format(latest.total, 'financial')}
                  </FinancialText>
                </PrivacyFilter>
              </Block>
              <Block
                style={{
                  fontSize: 12,
                  color:
                    latest.gain < 0
                      ? theme.reportsNumberNegative
                      : theme.reportsNumberPositive,
                }}
              >
                <PrivacyFilter activationFilters={[!isCardHovered]}>
                  <FinancialText>
                    {t('{{gain}} gain', {
                      gain: format(latest.gain, 'financial-with-sign'),
                    })}
                  </FinancialText>
                </PrivacyFilter>
              </Block>
            </View>
          )}
        </View>

        {data ? (
          <PortfolioValueGraph
            history={data}
            interval={interval}
            mode={meta?.mode ?? 'total'}
            compact
            showTooltip={!isEditing && !isNarrowWidth}
            style={{ height: 'auto', flex: 1 }}
          />
        ) : (
          <LoadingIndicator />
        )}
      </View>
    </ReportCard>
  );
}
