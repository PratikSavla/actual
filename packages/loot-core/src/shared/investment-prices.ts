// Daily closing prices, indexed for "latest price on or before a date".

export type PricePoint = {
  security_id: string;
  // YYYY-MM-DD
  date: string;
  close: number;
};

export type PriceIndex = {
  /** The latest price on or before `date`. */
  latest(securityId: string, date: string): PricePoint | null;
  /** The price before the latest one on or before `date`. */
  previous(securityId: string, date: string): PricePoint | null;
};

/** Position of the latest price on or before `date`, or -1. */
function priceIndexAt(list: readonly PricePoint[], date: string): number {
  let lo = 0;
  let hi = list.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].date <= date) {
      found = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return found;
}

/** Index of daily closes per security, for "latest price on or before". */
export function createPriceIndex(prices: readonly PricePoint[]): PriceIndex {
  const bySecurity = new Map<string, PricePoint[]>();
  for (const price of prices) {
    const list = bySecurity.get(price.security_id) ?? [];
    list.push(price);
    bySecurity.set(price.security_id, list);
  }
  for (const list of bySecurity.values()) {
    list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }

  return {
    latest(securityId, date) {
      const list = bySecurity.get(securityId);
      const idx = list ? priceIndexAt(list, date) : -1;
      return list && idx !== -1 ? list[idx] : null;
    },
    previous(securityId, date) {
      const list = bySecurity.get(securityId);
      const idx = list ? priceIndexAt(list, date) : -1;
      return list && idx > 0 ? list[idx - 1] : null;
    },
  };
}
