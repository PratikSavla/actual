import { PriceProviderError } from '#app-prices/provider';

// The step of running a source that went wrong, shown when testing a source
export type PriceSourceStage =
  | 'definition'
  | 'fetch'
  | 'decompress'
  | 'parse'
  | 'empty';

export class PriceSourceError extends PriceProviderError {
  stage: PriceSourceStage;

  constructor(stage: PriceSourceStage, message: string, status?: number) {
    super(message, status);
    this.name = 'PriceSourceError';
    this.stage = stage;
  }
}
