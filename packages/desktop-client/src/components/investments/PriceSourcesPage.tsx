import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { Button } from '@actual-app/components/button';
import { Select } from '@actual-app/components/select';
import { Text } from '@actual-app/components/text';
import { theme } from '@actual-app/components/theme';
import { View } from '@actual-app/components/view';
import { useQuery } from '@tanstack/react-query';

import { Link } from '#components/common/Link';
import { Page } from '#components/Page';
import { investmentQueries } from '#investments';

import { draftFrom, newDraft } from './priceSourceDraft';
import type { SourceDraft, StarterKind } from './priceSourceDraft';
import { PriceSourceEditor } from './PriceSourceEditor';

const LIST_ROW = {
  justifyContent: 'space-between',
  padding: '8px 12px',
  borderRadius: 0,
  borderBottom: `1px solid ${theme.tableBorder}`,
} as const;

export function PriceSourcesPage() {
  const { t } = useTranslation();
  const { data: custom = [] } = useQuery(
    investmentQueries.customPriceSources(),
  );
  const { data: builtIn = [] } = useQuery(
    investmentQueries.builtInPriceSources(),
  );
  const [draft, setDraft] = useState<SourceDraft | null>(null);
  const [starter, setStarter] = useState<StarterKind>('per-symbol-csv');

  const kindLabel = (kind: string) =>
    kind === 'daily-file' ? t('Daily file') : t('Per symbol');

  return (
    <Page header={t('Price sources')}>
      <View style={{ marginBottom: 12, gap: 6 }}>
        <Link variant="internal" to="/securities">
          <Trans>Back to securities</Trans>
        </Link>
        <Text style={{ color: theme.pageTextLight }}>
          <Trans>
            Prices are downloaded through your sync server. Describe a new
            source here to get daily closes for securities other sources don't
            cover; test it before saving.
          </Trans>
        </Text>
      </View>

      <View style={{ flexDirection: 'row', gap: 20, flex: 1, minHeight: 0 }}>
        <View style={{ width: 300, gap: 12 }}>
          <View
            style={{
              border: `1px solid ${theme.tableBorder}`,
              borderRadius: 6,
            }}
          >
            <Text style={{ ...LIST_ROW, fontWeight: 600 }}>
              <Trans>Built in</Trans>
            </Text>
            {builtIn.length === 0 && (
              <Text style={{ ...LIST_ROW, color: theme.pageTextLight }}>
                <Trans>Not connected to a sync server</Trans>
              </Text>
            )}
            {builtIn.map(source => (
              <View
                key={source.id}
                style={{ ...LIST_ROW, flexDirection: 'row' }}
              >
                <Text>{source.name}</Text>
                <Text style={{ color: theme.pageTextLight }}>
                  {source.kind === 'api'
                    ? t('Search and history')
                    : kindLabel(source.kind)}
                </Text>
              </View>
            ))}
          </View>

          <View
            style={{
              border: `1px solid ${theme.tableBorder}`,
              borderRadius: 6,
            }}
          >
            <Text style={{ ...LIST_ROW, fontWeight: 600 }}>
              <Trans>Your sources</Trans>
            </Text>
            {custom.length === 0 && (
              <Text style={{ ...LIST_ROW, color: theme.pageTextLight }}>
                <Trans>None yet</Trans>
              </Text>
            )}
            {custom.map(source => (
              <Button
                key={source.id}
                variant="bare"
                onPress={() => setDraft(draftFrom(source))}
                style={{
                  ...LIST_ROW,
                  backgroundColor:
                    draft?.id === source.id
                      ? theme.tableRowBackgroundHighlight
                      : undefined,
                }}
              >
                <Text style={{ fontWeight: 600 }}>{source.name}</Text>
                <Text style={{ color: theme.pageTextLight }}>
                  {source.enabled
                    ? kindLabel(source.definition.kind)
                    : t('Off')}
                </Text>
              </Button>
            ))}
          </View>

          <View style={{ gap: 6 }}>
            <Select
              value={starter}
              onChange={setStarter}
              options={[
                ['per-symbol-csv', t('Start from: CSV per symbol')],
                ['per-symbol-json', t('Start from: JSON API per symbol')],
                ['daily-file', t('Start from: daily file')],
              ]}
            />
            <Button onPress={() => setDraft(newDraft(starter))}>
              <Trans>Add source</Trans>
            </Button>
          </View>
        </View>

        {draft ? (
          <PriceSourceEditor
            key={draft.id}
            initial={draft}
            onSaved={() => setDraft(null)}
            onDeleted={() => setDraft(null)}
          />
        ) : (
          <Text style={{ color: theme.pageTextLight }}>
            <Trans>Pick a source to edit, or add one.</Trans>
          </Text>
        )}
      </View>
    </Page>
  );
}
