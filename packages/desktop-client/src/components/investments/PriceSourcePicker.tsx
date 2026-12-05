import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { Button } from '@actual-app/components/button';
import { Input } from '@actual-app/components/input';
import { Select } from '@actual-app/components/select';
import { Text } from '@actual-app/components/text';
import { View } from '@actual-app/components/view';
import { customProvider } from '@actual-app/core/shared/price-sources';
import type {
  SecurityEntity,
  SecurityPriceProvider,
} from '@actual-app/core/types/models';
import { useQuery } from '@tanstack/react-query';

import {
  investmentQueries,
  useUpdatePricesMutation,
  useUpdateSecurityMutation,
} from '#investments';

/** Where a security's prices come from, and its symbol there. */
export function PriceSourcePicker({ security }: { security: SecurityEntity }) {
  const { t } = useTranslation();
  const { data: builtIn = [] } = useQuery(
    investmentQueries.builtInPriceSources(),
  );
  const { data: custom = [] } = useQuery(
    investmentQueries.customPriceSources(),
  );
  const updateSecurity = useUpdateSecurityMutation();
  const updatePrices = useUpdatePricesMutation();
  const [provider, setProvider] = useState<SecurityPriceProvider>(
    security.provider,
  );
  const [symbol, setSymbol] = useState(
    security.provider_symbol ?? security.symbol,
  );

  const isManual = provider === 'manual';
  const isChanged =
    provider !== security.provider ||
    (!isManual && symbol !== (security.provider_symbol ?? security.symbol));
  const options: Array<readonly [SecurityPriceProvider, string]> = [
    ['manual', t('Enter prices by hand')],
    ...builtIn.map(
      source => [source.id as SecurityPriceProvider, source.name] as const,
    ),
    ...custom.map(source => [customProvider(source.id), source.name] as const),
  ];
  // Keep the current choice listed while the server's list is loading
  if (!options.some(([value]) => value === security.provider)) {
    options.push([security.provider, security.provider]);
  }

  function onSave() {
    updateSecurity.mutate(
      {
        id: security.id,
        provider,
        provider_symbol: isManual ? null : symbol.trim().toUpperCase(),
      },
      {
        onSuccess: () => {
          if (!isManual) {
            updatePrices.mutate({ securityIds: [security.id], force: true });
          }
        },
      },
    );
  }

  return (
    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
      <Text>
        <Trans>Price source</Trans>
      </Text>
      <Select value={provider} onChange={setProvider} options={options} />
      {!isManual && (
        <Input
          value={symbol}
          aria-label={t('Symbol at the price source')}
          onChangeValue={setSymbol}
          style={{ width: 150 }}
        />
      )}
      <Button
        isDisabled={!isChanged || (!isManual && symbol.trim() === '')}
        onPress={onSave}
      >
        <Trans>Save</Trans>
      </Button>
      {!isManual && (
        <Button
          variant="bare"
          isDisabled={updatePrices.isPending}
          onPress={() =>
            updatePrices.mutate({ securityIds: [security.id], force: true })
          }
        >
          <Trans>Refresh prices</Trans>
        </Button>
      )}
    </View>
  );
}
