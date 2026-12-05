import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { Button } from '@actual-app/components/button';
import { Input } from '@actual-app/components/input';
import { Text } from '@actual-app/components/text';
import { theme } from '@actual-app/components/theme';
import { View } from '@actual-app/components/view';
import * as monthUtils from '@actual-app/core/shared/months';
import type {
  PriceSourceDefinition,
  PriceSourceTestError,
} from '@actual-app/core/types/models';
import type { TFunction } from 'i18next';

import { useTestPriceSourceMutation } from '#investments';

type PriceSourceTestProps = {
  sourceId: string;
  definition: PriceSourceDefinition | null;
};

function stageLabel(stage: PriceSourceTestError['stage'], t: TFunction) {
  switch (stage) {
    case 'definition':
      return t('The source description has a problem');
    case 'fetch':
      return t('Downloading failed');
    case 'decompress':
      return t('Unpacking the file failed');
    case 'parse':
      return t('Reading the file failed');
    case 'empty':
      return t('No prices were found');
    default:
      return t('The test could not run');
  }
}

/** Runs the definition on one symbol and shows what it read. */
export function PriceSourceTest({
  sourceId,
  definition,
}: PriceSourceTestProps) {
  const { t } = useTranslation();
  const test = useTestPriceSourceMutation();
  const today = monthUtils.currentDay();
  const [symbol, setSymbol] = useState('');
  const [from, setFrom] = useState(monthUtils.subDays(today, 30));
  const [to, setTo] = useState(today);
  const answer = test.data;

  return (
    <View
      style={{
        gap: 8,
        padding: 12,
        border: `1px solid ${theme.tableBorder}`,
        borderRadius: 6,
      }}
    >
      <Text style={{ fontWeight: 600 }}>
        <Trans>Test this source</Trans>
      </Text>
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
        <Input
          value={symbol}
          aria-label={t('Symbol to test')}
          placeholder={t('Symbol')}
          onChangeValue={setSymbol}
          style={{ width: 160 }}
        />
        <Input
          value={from}
          aria-label={t('From date')}
          onChangeValue={setFrom}
          style={{ width: 110 }}
        />
        <Input
          value={to}
          aria-label={t('To date')}
          onChangeValue={setTo}
          style={{ width: 110 }}
        />
        <Button
          isDisabled={!definition || symbol.trim() === '' || test.isPending}
          onPress={() =>
            definition &&
            test.mutate({
              id: sourceId,
              definition,
              symbol: symbol.trim().toUpperCase(),
              from,
              to,
            })
          }
        >
          {test.isPending ? <Trans>Testing…</Trans> : <Trans>Test</Trans>}
        </Button>
      </View>
      {definition?.kind === 'daily-file' && (
        <Text style={{ fontSize: 11, color: theme.pageTextLight }}>
          <Trans>
            Daily files are tested on the 10 days up to the "to" date.
          </Trans>
        </Text>
      )}

      {test.error && (
        <Text style={{ color: theme.errorText }}>{test.error.message}</Text>
      )}
      {answer && 'error' in answer && (
        <View style={{ gap: 2 }}>
          <Text style={{ color: theme.errorText, fontWeight: 600 }}>
            {stageLabel(answer.error.stage, t)}
          </Text>
          <Text style={{ color: theme.errorText }}>{answer.error.message}</Text>
        </View>
      )}
      {answer && 'result' in answer && (
        <View style={{ gap: 2 }}>
          <Text style={{ color: theme.noticeTextLight }}>
            {t('Read {{count}} prices.', { count: answer.result.count })}
          </Text>
          {[...answer.result.first, ...answer.result.last]
            .filter(
              (price, index, all) =>
                all.findIndex(other => other.date === price.date) === index,
            )
            .map(price => (
              <View key={price.date} style={{ flexDirection: 'row', gap: 15 }}>
                <Text style={{ width: 100 }}>{price.date}</Text>
                <Text>{price.close}</Text>
              </View>
            ))}
        </View>
      )}
    </View>
  );
}
