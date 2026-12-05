import type { ReactNode } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { Input } from '@actual-app/components/input';
import { Select } from '@actual-app/components/select';
import { Text } from '@actual-app/components/text';
import { theme } from '@actual-app/components/theme';
import { Toggle } from '@actual-app/components/toggle';
import { View } from '@actual-app/components/view';
import type { PriceSourceDefinition } from '@actual-app/core/types/models';

import { withFields, withLayout } from './priceSourceDraft';

type PriceSourceFormProps = {
  definition: PriceSourceDefinition;
  onChange: (definition: PriceSourceDefinition) => void;
};

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <View style={{ gap: 3 }}>
      <Text style={{ fontWeight: 600 }}>{label}</Text>
      {children}
      {hint && (
        <Text style={{ fontSize: 11, color: theme.pageTextLight }}>{hint}</Text>
      )}
    </View>
  );
}

const ROW = { flexDirection: 'row', gap: 12, flexWrap: 'wrap' } as const;

/** Edits the common case: one layout. Anything more is edited as JSON. */
export function PriceSourceForm({
  definition,
  onChange,
}: PriceSourceFormProps) {
  const { t } = useTranslation();
  const layout = definition.layouts[0];
  const isDailyFile = definition.kind === 'daily-file';
  const setFields = (change: Partial<typeof layout.fields>) =>
    onChange(withFields(definition, change));

  return (
    <View style={{ gap: 12 }}>
      {definition.layouts.length > 1 && (
        <Text style={{ color: theme.warningText }}>
          <Trans>
            This source has several layouts. The form edits the first one; use
            the JSON tab for the others.
          </Trans>
        </Text>
      )}
      <View style={ROW}>
        <Field label={t('Kind')}>
          <Select
            value={definition.kind}
            onChange={kind => onChange({ ...definition, kind })}
            options={[
              ['per-symbol', t('One request per symbol')],
              ['daily-file', t('One file per day with every symbol')],
            ]}
          />
        </Field>
        <Field label={t('Currency')}>
          <Input
            value={definition.currency ?? ''}
            placeholder={t('e.g. USD')}
            onChangeValue={currency =>
              onChange({
                ...definition,
                currency: currency.trim().toUpperCase() || null,
              })
            }
            style={{ width: 90 }}
          />
        </Field>
        {isDailyFile && (
          <Field label={t('Skip weekends')}>
            <Toggle
              id="price-source-skip-weekends"
              isOn={definition.skipWeekends === true}
              onToggle={skipWeekends =>
                onChange({ ...definition, skipWeekends })
              }
            />
          </Field>
        )}
      </View>

      <Field
        label={t('URL')}
        hint={
          isDailyFile
            ? t(
                'Use {date:yyyyMMdd} (any date-fns pattern, add |upper for capitals) for the day, and {secret} for an API key.',
              )
            : t(
                'Use {symbol}, {from} and {to} (optionally {from:yyyy-MM-dd} or {from:unix}), and {secret} for an API key.',
              )
        }
      >
        <Input
          value={layout.url}
          onChangeValue={url => onChange(withLayout(definition, { url }))}
        />
      </Field>

      <View style={ROW}>
        <Field label={t('Format')}>
          <Select
            value={layout.format}
            onChange={format => onChange(withLayout(definition, { format }))}
            options={[
              ['csv', t('CSV')],
              ['json', t('JSON')],
            ]}
          />
        </Field>
        <Field label={t('Compression')}>
          <Select
            value={layout.compression}
            onChange={compression =>
              onChange(withLayout(definition, { compression }))
            }
            options={[
              ['none', t('None')],
              ['zip', t('Zip')],
              ['gzip', t('Gzip')],
            ]}
          />
        </Field>
        {layout.format === 'json' && (
          <Field label={t('Path to the rows')}>
            <Input
              value={layout.jsonRows ?? ''}
              placeholder={t('e.g. data.prices')}
              onChangeValue={jsonRows =>
                onChange(
                  withLayout(definition, { jsonRows: jsonRows || undefined }),
                )
              }
              style={{ width: 160 }}
            />
          </Field>
        )}
      </View>

      <View style={ROW}>
        <Field
          label={
            isDailyFile ? t('Symbol column') : t('Symbol column (optional)')
          }
          hint={t('A column name, or a template like {Code}-{Series}')}
        >
          <Input
            value={layout.fields.symbol ?? ''}
            onChangeValue={symbol => setFields({ symbol: symbol || undefined })}
            style={{ width: 170 }}
          />
        </Field>
        {!isDailyFile && (
          <Field label={t('Date column')}>
            <Input
              value={layout.fields.date ?? ''}
              onChangeValue={date => setFields({ date: date || undefined })}
              style={{ width: 120 }}
            />
          </Field>
        )}
        <Field label={t('Close column')}>
          <Input
            value={layout.fields.close}
            onChangeValue={close => setFields({ close })}
            style={{ width: 120 }}
          />
        </Field>
        {isDailyFile && (
          <Field label={t('Name column (optional)')}>
            <Input
              value={layout.fields.name ?? ''}
              onChangeValue={name => setFields({ name: name || undefined })}
              style={{ width: 150 }}
            />
          </Field>
        )}
        {!isDailyFile && (
          <Field
            label={t('Date format')}
            hint={t('A date-fns pattern, or unix / unix-ms')}
          >
            <Input
              value={layout.dateFormat ?? ''}
              placeholder={t('yyyy-MM-dd')}
              onChangeValue={dateFormat =>
                onChange(
                  withLayout(definition, {
                    dateFormat: dateFormat || undefined,
                  }),
                )
              }
              style={{ width: 120 }}
            />
          </Field>
        )}
      </View>
    </View>
  );
}
