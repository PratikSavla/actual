import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { Button } from '@actual-app/components/button';
import { Text } from '@actual-app/components/text';
import { theme } from '@actual-app/components/theme';
import { View } from '@actual-app/components/view';
import type { SecurityEntity } from '@actual-app/core/types/models';
import { useQuery } from '@tanstack/react-query';

import { SecurityAutocomplete } from '#components/autocomplete/SecurityAutocomplete';
import { Page } from '#components/Page';
import { useNavigate } from '#hooks/useNavigate';
import { investmentQueries, useUpdatePricesMutation } from '#investments';

import { SecurityDetails } from './SecurityDetails';

export function SecuritiesPage() {
  const { t } = useTranslation();
  const { data: securities = [] } = useQuery(investmentQueries.securityList());
  const { data: holdings = [] } = useQuery(investmentQueries.holdings());
  const { data: isServerAvailable } = useQuery(
    investmentQueries.priceServerAvailable(),
  );
  const updatePrices = useUpdatePricesMutation();
  const navigate = useNavigate();
  const [selectedId, setSelectedId] = useState<SecurityEntity['id'] | null>(
    null,
  );
  const selected =
    securities.find(security => security.id === selectedId) ??
    securities[0] ??
    null;

  const unitsBySecurity = new Map<string, number>();
  const latestBySecurity = new Map<string, { price: number; date: string }>();
  for (const account of holdings) {
    for (const holding of account.holdings) {
      unitsBySecurity.set(
        holding.security_id,
        (unitsBySecurity.get(holding.security_id) ?? 0) + holding.units,
      );
      if (holding.latestPrice != null && holding.latestPriceDate) {
        latestBySecurity.set(holding.security_id, {
          price: holding.latestPrice,
          date: holding.latestPriceDate,
        });
      }
    }
  }

  return (
    <Page header={t('Securities')}>
      <View style={{ flexDirection: 'row', gap: 10, marginBottom: 15 }}>
        <View style={{ width: 300 }}>
          <SecurityAutocomplete
            value={null}
            clearOnSelect
            inputProps={{ placeholder: t('Add a security by ticker or name') }}
            onSelect={id => id && setSelectedId(id)}
          />
        </View>
        <Button
          isDisabled={updatePrices.isPending}
          onPress={() => updatePrices.mutate({ force: true })}
        >
          {updatePrices.isPending ? (
            <Trans>Updating prices…</Trans>
          ) : (
            <Trans>Update all prices</Trans>
          )}
        </Button>
        <Button onPress={() => navigate('/securities/sources')}>
          <Trans>Price sources</Trans>
        </Button>
      </View>

      {isServerAvailable === false && (
        <Text style={{ color: theme.warningText, marginBottom: 10 }}>
          <Trans>
            Prices are downloaded through the sync server. Without one, enter
            prices by hand below.
          </Trans>
        </Text>
      )}

      {securities.length === 0 ? (
        <Text style={{ color: theme.pageTextLight }}>
          <Trans>
            No securities yet. Add one above, or pick one in the Security column
            of an investment account.
          </Trans>
        </Text>
      ) : (
        <View style={{ flexDirection: 'row', gap: 20, flex: 1, minHeight: 0 }}>
          <View
            style={{
              width: 320,
              overflowY: 'auto',
              border: `1px solid ${theme.tableBorder}`,
              borderRadius: 6,
            }}
          >
            {securities.map(security => {
              const latest = latestBySecurity.get(security.id);
              const isSelected = selected?.id === security.id;
              return (
                <Button
                  key={security.id}
                  variant="bare"
                  onPress={() => setSelectedId(security.id)}
                  style={{
                    justifyContent: 'space-between',
                    padding: '8px 12px',
                    borderRadius: 0,
                    borderBottom: `1px solid ${theme.tableBorder}`,
                    backgroundColor: isSelected
                      ? theme.tableRowBackgroundHighlight
                      : undefined,
                  }}
                >
                  <View style={{ alignItems: 'flex-start' }}>
                    <Text style={{ fontWeight: 600 }}>{security.symbol}</Text>
                    <Text style={{ fontSize: 11, color: theme.pageTextLight }}>
                      {security.name ?? ''}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text>
                      {latest
                        ? latest.price.toLocaleString(undefined, {
                            maximumFractionDigits: 4,
                          })
                        : '—'}
                    </Text>
                    <Text style={{ fontSize: 11, color: theme.pageTextLight }}>
                      {t('{{units}} held', {
                        units: (
                          unitsBySecurity.get(security.id) ?? 0
                        ).toLocaleString(undefined, {
                          maximumFractionDigits: 4,
                        }),
                      })}
                    </Text>
                  </View>
                </Button>
              );
            })}
          </View>
          {selected && (
            <SecurityDetails key={selected.id} security={selected} />
          )}
        </View>
      )}
    </Page>
  );
}
