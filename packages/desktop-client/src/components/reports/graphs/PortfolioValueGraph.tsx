import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { CSSProperties } from '@actual-app/components/styles';
import { theme } from '@actual-app/components/theme';
import type {
  PortfolioHistory,
  PortfolioHistoryPoint,
  PortfolioInterval,
} from '@actual-app/core/server/investments/portfolio';
import * as monthUtils from '@actual-app/core/shared/months';
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

import {
  getColorScale,
  useRechartsAnimation,
} from '#components/reports/chart-theme';
import { Container } from '#components/reports/Container';
import { useFormat } from '#hooks/useFormat';
import { useLocale } from '#hooks/useLocale';
import { usePrivacyMode } from '#hooks/usePrivacyMode';

import { PortfolioValueTooltip } from './PortfolioValueTooltip';
import { computePadding } from './util/computePadding';

export type PortfolioGraphMode = 'total' | 'securities';

type PortfolioValueGraphProps = {
  history: PortfolioHistory;
  interval: PortfolioInterval;
  mode: PortfolioGraphMode;
  compact?: boolean;
  showTooltip?: boolean;
  style?: CSSProperties;
};

export function PortfolioValueGraph({
  history,
  interval,
  mode,
  compact = false,
  showTooltip = true,
  style,
}: PortfolioValueGraphProps) {
  const { t } = useTranslation();
  const format = useFormat();
  const locale = useLocale();
  const privacyMode = usePrivacyMode();
  const animation = useRechartsAnimation({ animationDuration: 800 });
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const { points, symbols } = history;
  const colors = getColorScale('qualitative');
  const isStacked = mode === 'securities';
  const curve = interval === 'Monthly' ? 'monotone' : 'linear';
  const dateLabel = (date: string) =>
    monthUtils.format(
      date,
      interval === 'Monthly' ? 'MMM yyyy' : 'MMM d, yyyy',
      locale,
    );
  const moneyTick = (value: number) =>
    privacyMode ? '...' : format(Math.round(value), 'financial-no-decimals');

  return (
    <Container style={{ ...style, ...(compact && { height: 'auto' }) }}>
      {(width, height) => (
        <div onMouseLeave={() => setActiveIndex(null)}>
          <ComposedChart
            responsive
            width={width}
            height={height}
            data={points}
            margin={{
              top: 5,
              right: 0,
              left: compact
                ? 0
                : computePadding(
                    points.map(point => point.total),
                    value => format(value, 'financial-no-decimals'),
                  ),
              bottom: 0,
            }}
            onMouseMove={state => {
              const index = Number(state?.activeTooltipIndex);
              setActiveIndex(Number.isFinite(index) ? index : null);
            }}
          >
            {!compact && (
              <CartesianGrid strokeDasharray="3 3" vertical={false} />
            )}
            <XAxis
              dataKey="date"
              hide={compact}
              tickFormatter={dateLabel}
              minTickGap={40}
              tick={{ fill: theme.pageText }}
              tickLine={{ stroke: theme.pageText }}
            />
            <YAxis
              hide={compact}
              domain={['auto', 'auto']}
              tickFormatter={moneyTick}
              tick={{ fill: theme.pageText }}
              tickLine={{ stroke: theme.pageText }}
            />
            {showTooltip && (
              <Tooltip
                isAnimationActive={false}
                content={() => (
                  <PortfolioValueTooltip
                    point={
                      activeIndex != null ? points[activeIndex] : undefined
                    }
                    label={
                      activeIndex != null && points[activeIndex]
                        ? dateLabel(points[activeIndex].date)
                        : ''
                    }
                    symbols={symbols}
                    showSecurities={isStacked}
                    format={format}
                  />
                )}
              />
            )}
            {isStacked ? (
              [
                ...symbols.map((symbol, index) => (
                  <Area
                    key={symbol}
                    name={symbol}
                    type={curve}
                    stackId="value"
                    // Symbols such as BRK.B would be read as a path by a
                    // string dataKey
                    dataKey={(point: PortfolioHistoryPoint) =>
                      point.bySecurity[symbol] ?? 0
                    }
                    stroke={colors[index % colors.length]}
                    fill={colors[index % colors.length]}
                    fillOpacity={0.5}
                    dot={false}
                    {...animation}
                  />
                )),
                <Area
                  key="cash"
                  name={t('Cash')}
                  type={curve}
                  stackId="value"
                  dataKey="cash"
                  stroke={theme.pageTextSubdued}
                  fill={theme.pageTextSubdued}
                  fillOpacity={0.3}
                  dot={false}
                  {...animation}
                />,
              ]
            ) : (
              <Area
                name={t('Total value')}
                type={curve}
                dataKey="total"
                stroke={theme.reportsChartFill}
                strokeWidth={2}
                fill={theme.reportsChartFill}
                fillOpacity={0.2}
                dot={false}
                {...animation}
              />
            )}
            <Line
              name={t('Net invested')}
              type="stepAfter"
              dataKey="netInvested"
              stroke={theme.pageTextLight}
              strokeDasharray="5 4"
              strokeWidth={compact ? 1 : 2}
              dot={false}
              {...animation}
            />
          </ComposedChart>
        </div>
      )}
    </Container>
  );
}
