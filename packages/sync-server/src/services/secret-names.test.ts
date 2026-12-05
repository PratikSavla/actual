import { describe, expect, it } from 'vitest';

import { isKnownSecretName, priceSourceSecretName } from './secrets-service';

describe('secret names', () => {
  it('accepts bank sync secrets and price source keys', () => {
    expect(isKnownSecretName('simplefin_token')).toBe(true);
    expect(isKnownSecretName(priceSourceSecretName('0B6F-AA21'))).toBe(true);
  });

  it('rejects anything else', () => {
    expect(isKnownSecretName('price_source_')).toBe(false);
    expect(isKnownSecretName('price_source_../x')).toBe(false);
    expect(isKnownSecretName('admin_password')).toBe(false);
  });
});
