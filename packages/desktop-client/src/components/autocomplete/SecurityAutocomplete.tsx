import { useEffect, useState } from 'react';
import type { ComponentProps } from 'react';
import { Trans, useTranslation } from 'react-i18next';

import { theme } from '@actual-app/components/theme';
import { View } from '@actual-app/components/view';
import { send } from '@actual-app/core/platform/client/connection';
import type {
  SecurityEntity,
  SecuritySearchResult,
} from '@actual-app/core/types/models';
import { css } from '@emotion/css';
import { useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';

import { investmentQueries, useCreateSecurityMutation } from '#investments';

import { Autocomplete } from './Autocomplete';
import { ItemHeader } from './ItemHeader';

const SEARCH_DEBOUNCE_MS = 300;
const REMOTE_ID_PREFIX = 'remote:';

type SecurityItem = {
  id: string;
  // Shown in the input once selected
  name: string;
  description: string | null;
  isRemote: boolean;
  result?: SecuritySearchResult;
};

function toLocalItem(security: SecurityEntity): SecurityItem {
  return {
    id: security.id,
    name: security.symbol,
    description: [security.name, security.exchange].filter(Boolean).join(' · '),
    isRemote: false,
  };
}

function toRemoteItem(
  result: SecuritySearchResult,
  t: TFunction,
): SecurityItem {
  const source = result.source_name;
  return {
    // The same symbol can come from several sources
    id: `${REMOTE_ID_PREFIX}${result.provider}:${result.symbol}`,
    name: result.symbol,
    description: result.is_suggestion
      ? t('Use "{{symbol}}" from {{source}}', {
          symbol: result.symbol,
          source,
        })
      : [
          result.name,
          result.exchange,
          // Only worth saying when the exchange doesn't already say it
          source &&
            source !== result.exchange &&
            t('via {{source}}', { source }),
        ]
          .filter(Boolean)
          .join(' · '),
    isRemote: true,
    result,
  };
}

function matchesQuery(item: SecurityItem, query: string) {
  const term = query.trim().toUpperCase();
  return (
    term === '' ||
    item.name.toUpperCase().includes(term) ||
    (item.description ?? '').toUpperCase().includes(term)
  );
}

/**
 * Debounced online search, skipping symbols already in the budget. Results
 * are kept with the query they answer, so a stale answer is never shown
 * (or picked with Enter) for newer text.
 */
function useRemoteSecuritySearch(query: string) {
  const term = query.trim();
  const [answer, setAnswer] = useState<{
    term: string;
    results: SecuritySearchResult[];
  } | null>(null);

  useEffect(() => {
    if (term === '') {
      return;
    }
    let isCurrent = true;
    const timer = setTimeout(async () => {
      try {
        const { results } = await send('securities-search', { query: term });
        if (isCurrent) {
          setAnswer({ term, results: results.filter(result => !result.id) });
        }
      } catch (error) {
        console.error('Security search failed', error);
        if (isCurrent) {
          setAnswer({ term, results: [] });
        }
      }
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [term]);

  const isAnswered = answer?.term === term;
  return {
    results: isAnswered ? answer.results : [],
    isSearching: term !== '' && !isAnswered,
  };
}

type SecurityAutocompleteProps = {
  value: SecurityEntity['id'] | null | undefined;
  onSelect: (id: SecurityEntity['id'] | null) => void;
  // Gets the highlighted security, or null while an online result (not yet
  // in the budget) or nothing is highlighted
  onUpdate?: (id: SecurityEntity['id'] | null, text: string) => void;
} & Omit<
  ComponentProps<typeof Autocomplete<SecurityItem>>,
  'value' | 'onSelect' | 'onUpdate' | 'suggestions' | 'type'
>;

export function SecurityAutocomplete({
  value,
  onSelect,
  onUpdate,
  ...props
}: SecurityAutocompleteProps) {
  const { t } = useTranslation();
  const { data: securities = [] } = useQuery(investmentQueries.securityList());
  const createSecurity = useCreateSecurityMutation();
  const [query, setQuery] = useState('');
  const { results, isSearching } = useRemoteSecuritySearch(query);

  const localItems = securities.map(toLocalItem);
  // A result added since the search ran is listed with the budget's own
  const isInBudget = (result: SecuritySearchResult) =>
    securities.some(
      security =>
        security.provider === result.provider &&
        (security.provider_symbol || security.symbol).toUpperCase() ===
          result.symbol.toUpperCase(),
    );
  const remoteItems = results
    .filter(result => !isInBudget(result))
    .map(result => toRemoteItem(result, t));
  const suggestions = [...localItems, ...remoteItems];

  async function handleSelect(id: string | null) {
    if (!id || !id.startsWith(REMOTE_ID_PREFIX)) {
      onSelect(id);
      return;
    }
    const item = remoteItems.find(remote => remote.id === id);
    if (!item?.result) {
      return;
    }
    const newId = await createSecurity.mutateAsync({
      symbol: item.result.symbol,
      name: item.result.name,
      exchange: item.result.exchange,
      quote_type: item.result.quote_type,
      currency: item.result.currency ?? null,
      provider: item.result.provider,
      provider_symbol: item.result.symbol,
    });
    onSelect(newId);
  }

  return (
    <Autocomplete
      strict
      highlightFirst
      value={value ?? null}
      suggestions={suggestions}
      filterSuggestions={(items, text) =>
        items.filter(item => item.isRemote || matchesQuery(item, text))
      }
      onUpdate={(id: string | null, text: string) => {
        setQuery(text ?? '');
        onUpdate?.(id?.startsWith(REMOTE_ID_PREFIX) ? null : id, text);
      }}
      onSelect={(id: string | null) => {
        // The create mutation already tells the user why it failed
        handleSelect(id).catch(error =>
          console.error('Could not add the security', error),
        );
      }}
      renderItems={(items, getItemProps, highlightedIndex) => (
        <SecurityList
          items={items}
          getItemProps={getItemProps}
          highlightedIndex={highlightedIndex}
          isSearching={isSearching}
          emptyLabel={
            query.trim()
              ? t('No matching securities')
              : t('Type a ticker or name to search')
          }
        />
      )}
      {...props}
    />
  );
}

type SecurityListProps = {
  items: SecurityItem[];
  getItemProps: (arg: { item: SecurityItem }) => ComponentProps<typeof View>;
  highlightedIndex: number;
  isSearching: boolean;
  emptyLabel: string;
};

function SecurityList({
  items,
  getItemProps,
  highlightedIndex,
  isSearching,
  emptyLabel,
}: SecurityListProps) {
  const { t } = useTranslation();
  const firstRemote = items.findIndex(item => item.isRemote);

  return (
    <View style={{ maxHeight: 320, overflowY: 'auto' }}>
      {items.map((item, index) => (
        // Rows keep their height in a long, scrolling list
        <View key={item.id} style={{ flexShrink: 0 }}>
          {index === 0 && !item.isRemote && (
            <ItemHeader title={t('In this budget')} type="account" />
          )}
          {index === firstRemote && (
            <ItemHeader title={t('Search online')} type="account" />
          )}
          <View
            {...getItemProps({ item })}
            // See the note in Autocomplete's defaultRenderItems
            // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
            role="button"
            className={css({
              padding: '4px 9px',
              cursor: 'default',
              backgroundColor:
                highlightedIndex === index
                  ? theme.menuAutoCompleteBackgroundHover
                  : undefined,
            })}
          >
            <View style={{ fontWeight: 600 }}>{item.name}</View>
            {item.description && (
              <View style={{ fontSize: 11, color: theme.pageTextLight }}>
                {item.description}
              </View>
            )}
          </View>
        </View>
      ))}
      {items.length === 0 && (
        <View style={{ padding: '6px 9px', color: theme.pageTextLight }}>
          {isSearching ? t('Searching…') : emptyLabel}
        </View>
      )}
      {items.length > 0 && isSearching && firstRemote === -1 && (
        <View style={{ padding: '6px 9px', color: theme.pageTextLight }}>
          <Trans>Searching online…</Trans>
        </View>
      )}
    </View>
  );
}
