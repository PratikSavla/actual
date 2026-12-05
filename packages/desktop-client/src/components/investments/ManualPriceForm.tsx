import { useState } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { Button } from '@actual-app/components/button';
import { Input } from '@actual-app/components/input';
import { View } from '@actual-app/components/view';
import * as monthUtils from '@actual-app/core/shared/months';

import { parseDecimalInput } from '#investments';

export function ManualPriceForm({
  onSubmit,
}: {
  onSubmit: (date: string, close: number) => void;
}) {
  const { t } = useTranslation();
  const [date, setDate] = useState(monthUtils.currentDay());
  const [price, setPrice] = useState('');
  const parsed = parseDecimalInput(price);
  const isValid =
    /^\d{4}-\d{2}-\d{2}$/.test(date) && parsed != null && parsed >= 0;

  return (
    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
      <Input
        type="date"
        value={date}
        aria-label={t('Price date')}
        onChangeValue={setDate}
        style={{ width: 150 }}
      />
      <Input
        value={price}
        placeholder={t('Closing price')}
        aria-label={t('Closing price')}
        onChangeValue={setPrice}
        style={{ width: 140 }}
      />
      <Button
        isDisabled={!isValid}
        onPress={() => {
          if (parsed != null) {
            onSubmit(date, parsed);
          }
          setPrice('');
        }}
      >
        <Trans>Save price</Trans>
      </Button>
    </View>
  );
}
