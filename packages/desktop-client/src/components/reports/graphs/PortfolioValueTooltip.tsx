import { useTranslation } from 'react-i18next';

import { AlignedText } from '@actual-app/components/aligned-text';
import { theme } from '@actual-app/components/theme';
import type { PortfolioHistoryPoint } from '@actual-app/core/server/investments/portfolio';
import { css } from '@emotion/css';

import { FinancialText } from '#components/FinancialText';
import type { UseFormatResult } from '#hooks/useFormat';

type PortfolioValueTooltipProps = {
  point: PortfolioHistoryPoint | undefined;
  label: string;
  symbols: readonly string[];
  showSecurities: boolean;
  format: UseFormatResult;
};

export function PortfolioValueTooltip({
  point,
  label,
  symbols,
  showSecurities,
  format,
}: PortfolioValueTooltipProps) {
  const { t } = useTranslation();
  if (!point) {
    return null;
  }
  const money = (value: number) => (
    <FinancialText>{format(value, 'financial')}</FinancialText>
  );

  return (
    <div
      className={css({
        pointerEvents: 'none',
        borderRadius: 2,
        border: `1px solid ${theme.menuBorder}`,
        backgroundColor: theme.menuBackground,
        color: theme.menuItemText,
        padding: 10,
        minWidth: 200,
      })}
    >
      <div style={{ marginBottom: 10, fontWeight: 600 }}>{label}</div>
      <AlignedText left={t('Total value:')} right={money(point.total)} />
      <AlignedText left={t('Net invested:')} right={money(point.netInvested)} />
      <AlignedText
        left={t('Gain:')}
        right={
          <FinancialText
            style={{
              color:
                point.gain < 0
                  ? theme.reportsNumberNegative
                  : theme.reportsNumberPositive,
            }}
          >
            {format(point.gain, 'financial-with-sign')}
          </FinancialText>
        }
      />
      {showSecurities && (
        <div
          style={{
            marginTop: 8,
            paddingTop: 8,
            borderTop: `1px solid ${theme.menuBorder}`,
          }}
        >
          {symbols
            .filter(symbol => (point.bySecurity[symbol] ?? 0) !== 0)
            .map(symbol => (
              <AlignedText
                key={symbol}
                left={symbol}
                right={money(point.bySecurity[symbol] ?? 0)}
              />
            ))}
          {point.cash !== 0 && (
            <AlignedText left={t('Cash')} right={money(point.cash)} />
          )}
        </div>
      )}
    </div>
  );
}
