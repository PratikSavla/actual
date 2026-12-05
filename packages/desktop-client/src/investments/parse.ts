import { currencyToAmount } from '@actual-app/core/shared/util';

/** Parse user input such as "1,234.5" into a number, or null. */
export function parseDecimalInput(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed === '') {
    return null;
  }
  const parsed = currencyToAmount(trimmed);
  return parsed != null && Number.isFinite(parsed) ? parsed : null;
}
