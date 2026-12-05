import { useTranslation } from 'react-i18next';

import { send } from '@actual-app/core/platform/client/connection';
import { priceSourceSecretName } from '@actual-app/core/shared/price-sources';
import type {
  PriceSourceDefinition,
  PriceSourceEntity,
} from '@actual-app/core/types/models';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { v4 as uuidv4 } from 'uuid';

import { useMetadataPref } from '#hooks/useMetadataPref';
import { addNotification } from '#notifications/notificationsSlice';
import { useDispatch } from '#redux';

import { investmentQueries } from './queries';

function useNotify() {
  const dispatch = useDispatch();
  return (type: 'error' | 'message', message: string, error?: Error) => {
    if (error) {
      console.error(message, error);
    }
    dispatch(
      addNotification({
        notification: { id: uuidv4(), type, message, pre: error?.message },
      }),
    );
  };
}

export function useSavePriceSourceMutation() {
  const queryClient = useQueryClient();
  const notify = useNotify();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: (
      source: Omit<PriceSourceEntity, 'id'> & { id?: string },
    ): Promise<string> => send('price-source-save', source),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: investmentQueries.priceSources(),
      }),
    onError: error =>
      notify('error', t('Could not save the price source.'), error),
  });
}

export function useDeletePriceSourceMutation() {
  const queryClient = useQueryClient();
  const notify = useNotify();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: (id: string): Promise<void> =>
      send('price-source-delete', { id }),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: investmentQueries.priceSources(),
      }),
    onError: error =>
      notify('error', t('Could not delete the price source.'), error),
  });
}

/** Stores a source's API key on the sync server, never in the budget. */
export function useSavePriceSourceKeyMutation() {
  const notify = useNotify();
  const { t } = useTranslation();
  const [cloudFileId] = useMetadataPref('cloudFileId');
  return useMutation({
    mutationFn: async ({ id, key }: { id: string; key: string }) => {
      const result = await send('secret-set', {
        name: priceSourceSecretName(id),
        value: key || null,
        fileId: cloudFileId ?? null,
      });
      if (result && 'error' in result && result.error) {
        throw new Error(String(result.reason ?? result.error));
      }
    },
    onSuccess: () => notify('message', t('API key saved on the server.')),
    onError: error => notify('error', t('Could not save the API key.'), error),
  });
}

export function useTestPriceSourceMutation() {
  return useMutation({
    mutationFn: (request: {
      id: string;
      definition: PriceSourceDefinition;
      symbol: string;
      from: string;
      to: string;
    }) => send('price-source-test', request),
  });
}
