import * as monthUtils from '@actual-app/core/shared/months';
import type { PortfolioValueRange } from '@actual-app/core/types/models';

export const PORTFOLIO_RANGES: readonly PortfolioValueRange[] = [
  '3M',
  '6M',
  'YTD',
  '1Y',
  '3Y',
  '5Y',
  'ALL',
];

// "All" reaches back this far; the history starts at the first transaction
// anyway, so earlier days just come out empty and are trimmed
const ALL_TIME_YEARS = 40;

export type PortfolioQueryRange = {
  start: string;
  end: string;
  interval: 'Daily' | 'Weekly' | 'Monthly';
};

/** Dates and point spacing for a portfolio range, ending today. */
export function getPortfolioRange(
  range: PortfolioValueRange,
  today: string = monthUtils.currentDay(),
): PortfolioQueryRange {
  // Start at the first of the month, so ranges line up with month ends
  const monthsBack = (months: number) =>
    `${monthUtils.addMonths(today, -months)}-01`;
  switch (range) {
    case '3M':
      return { start: monthsBack(3), end: today, interval: 'Daily' };
    case '6M':
      return { start: monthsBack(6), end: today, interval: 'Weekly' };
    case 'YTD':
      return {
        start: `${today.slice(0, 4)}-01-01`,
        end: today,
        interval: 'Weekly',
      };
    case '1Y':
      return { start: monthsBack(12), end: today, interval: 'Weekly' };
    case '3Y':
      return { start: monthsBack(36), end: today, interval: 'Monthly' };
    case '5Y':
      return { start: monthsBack(60), end: today, interval: 'Monthly' };
    default:
      return {
        start: monthsBack(ALL_TIME_YEARS * 12),
        end: today,
        interval: 'Monthly',
      };
  }
}
