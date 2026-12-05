import { useState } from 'react';
import { TextArea } from 'react-aria-components';
import { Trans, useTranslation } from 'react-i18next';

import { Button } from '@actual-app/components/button';
import { baseInputStyle, Input } from '@actual-app/components/input';
import { Text } from '@actual-app/components/text';
import { theme } from '@actual-app/components/theme';
import { Toggle } from '@actual-app/components/toggle';
import { View } from '@actual-app/components/view';

import {
  useDeletePriceSourceMutation,
  useSavePriceSourceKeyMutation,
  useSavePriceSourceMutation,
} from '#investments';

import { parseDefinition, usesSecret } from './priceSourceDraft';
import type { SourceDraft } from './priceSourceDraft';
import { PriceSourceForm } from './PriceSourceForm';
import { PriceSourceTest } from './PriceSourceTest';

type PriceSourceEditorProps = {
  initial: SourceDraft;
  onSaved: (id: string) => void;
  onDeleted: () => void;
};

export function PriceSourceEditor({
  initial,
  onSaved,
  onDeleted,
}: PriceSourceEditorProps) {
  const { t } = useTranslation();
  const save = useSavePriceSourceMutation();
  const remove = useDeletePriceSourceMutation();
  const saveKey = useSavePriceSourceKeyMutation();
  const [draft, setDraft] = useState(initial);
  const [mode, setMode] = useState<'form' | 'json'>('form');
  const [jsonText, setJsonText] = useState('');
  const [apiKey, setApiKey] = useState('');

  const parsedJson = mode === 'json' ? parseDefinition(jsonText) : null;
  const jsonError =
    parsedJson && 'error' in parsedJson ? parsedJson.error : null;
  // While the JSON doesn't parse, nothing can be tested or saved
  const definition =
    parsedJson && 'definition' in parsedJson
      ? parsedJson.definition
      : jsonError
        ? null
        : draft.definition;

  function switchMode(next: 'form' | 'json') {
    if (next === 'json') {
      setJsonText(JSON.stringify(draft.definition, null, 2));
    } else if (definition) {
      setDraft({ ...draft, definition });
    } else {
      return;
    }
    setMode(next);
  }

  function onSave() {
    if (!definition) {
      return;
    }
    save.mutate(
      {
        id: draft.id,
        name: draft.name,
        enabled: draft.enabled,
        definition,
      },
      { onSuccess: onSaved },
    );
  }

  return (
    <View style={{ flex: 1, minWidth: 0, gap: 14, overflowY: 'auto' }}>
      <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-end' }}>
        <View style={{ gap: 3, flex: 1 }}>
          <Text style={{ fontWeight: 600 }}>
            <Trans>Name</Trans>
          </Text>
          <Input
            value={draft.name}
            placeholder={t('e.g. My broker')}
            onChangeValue={name => setDraft({ ...draft, name })}
          />
        </View>
        <View style={{ flexDirection: 'row', gap: 6, alignItems: 'center' }}>
          <Toggle
            id="price-source-enabled"
            isOn={draft.enabled}
            onToggle={enabled => setDraft({ ...draft, enabled })}
          />
          <Text>
            <Trans>Enabled</Trans>
          </Text>
        </View>
      </View>

      <View style={{ flexDirection: 'row', gap: 6 }}>
        <Button
          variant={mode === 'form' ? 'primary' : 'normal'}
          isDisabled={mode === 'json' && !definition}
          onPress={() => switchMode('form')}
        >
          <Trans>Form</Trans>
        </Button>
        <Button
          variant={mode === 'json' ? 'primary' : 'normal'}
          onPress={() => switchMode('json')}
        >
          <Trans>JSON</Trans>
        </Button>
      </View>

      {mode === 'form' ? (
        <PriceSourceForm
          definition={draft.definition}
          onChange={next => setDraft({ ...draft, definition: next })}
        />
      ) : (
        <View style={{ gap: 4 }}>
          <TextArea
            value={jsonText}
            aria-label={t('Source definition')}
            onChange={event => setJsonText(event.target.value)}
            style={{
              ...baseInputStyle,
              fontFamily: 'monospace',
              fontSize: 12,
              height: 320,
              resize: 'vertical',
            }}
          />
          {jsonError && (
            <Text style={{ color: theme.errorText }}>{jsonError}</Text>
          )}
        </View>
      )}

      {definition && usesSecret(definition) && (
        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
          <Text>
            <Trans>API key</Trans>
          </Text>
          <Input
            type="password"
            value={apiKey}
            aria-label={t('API key')}
            placeholder={t('Stored on the sync server, not in the budget')}
            onChangeValue={setApiKey}
            style={{ width: 300 }}
          />
          <Button
            isDisabled={apiKey === '' || saveKey.isPending}
            onPress={() =>
              saveKey.mutate(
                { id: draft.id, key: apiKey },
                { onSuccess: () => setApiKey('') },
              )
            }
          >
            <Trans>Save key</Trans>
          </Button>
        </View>
      )}

      <PriceSourceTest sourceId={draft.id} definition={definition} />

      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Button
          variant="primary"
          isDisabled={!definition || draft.name.trim() === '' || save.isPending}
          onPress={onSave}
        >
          <Trans>Save source</Trans>
        </Button>
        {!draft.isNew && (
          <Button
            isDisabled={remove.isPending}
            onPress={() => remove.mutate(draft.id, { onSuccess: onDeleted })}
          >
            <Trans>Delete</Trans>
          </Button>
        )}
      </View>
    </View>
  );
}
