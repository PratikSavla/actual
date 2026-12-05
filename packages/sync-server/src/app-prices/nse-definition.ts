// NSE (National Stock Exchange of India) end-of-day prices, from the daily
// "bhavcopy" files NSE publishes for every trading day. They cover every
// listing, including Sovereign Gold Bonds that other providers lack.
// Symbols are "<symbol>-<series>", e.g. SGBJUN31I-GB or RELIANCE-EQ.
import type { PriceSourceDefinition } from './declarative';

const SERIES_TYPES = {
  EQ: 'equity',
  BE: 'equity',
  BZ: 'equity',
  SM: 'equity',
  ST: 'equity',
  GB: 'bond',
  GS: 'bond',
  TB: 'bond',
  SG: 'bond',
};

export const NSE_DEFINITION: PriceSourceDefinition = {
  version: 1,
  kind: 'daily-file',
  currency: 'INR',
  exchange: 'NSE',
  skipWeekends: true,
  typeMap: SERIES_TYPES,
  layouts: [
    {
      // NSE moved to the "UDiFF" format on 8 July 2024
      from: '2024-07-08',
      url: 'https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_{date:yyyyMMdd}_F_0000.csv.zip',
      compression: 'zip',
      format: 'csv',
      fields: {
        symbol: '{TckrSymb}-{SctySrs}',
        close: 'ClsPric',
        name: 'FinInstrmNm',
        type: 'SctySrs',
      },
    },
    {
      to: '2024-07-07',
      url: 'https://nsearchives.nseindia.com/content/historical/EQUITIES/{date:yyyy}/{date:MMM|upper}/cm{date:ddMMMyyyy|upper}bhav.csv.zip',
      compression: 'zip',
      format: 'csv',
      fields: {
        symbol: '{SYMBOL}-{SERIES}',
        close: 'CLOSE',
        type: 'SERIES',
      },
    },
  ],
};
