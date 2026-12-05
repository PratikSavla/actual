import { useTranslation } from 'react-i18next';

import { send } from '@actual-app/core/platform/client/connection';
import type { PriceUpdateResult } from '@actual-app/core/server/investments/prices';
import type { SecurityEntity } from '@actual-app/core/types/models';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { v4 as uuidv4 } from 'uuid';

import { addNotification } from '#notifications/notificationsSlice';
import { useDispatch } from '#redux';

import { investmentQueries } from './queries';

type NewSecurity = Pick<SecurityEntity, 'symbol'> &
  Partial<Omit<SecurityEntity, 'id' | 'symbol'>>;

function useNotifyError() {
  const dispatch = useDispatch();
  return (message: string, error?: Error) => {
    console.error(message, error);
    dispatch(
      addNotification({
        notification: {
          id: uuidv4(),
          type: 'error',
          message,
          pre: error?.message,
        },
      }),
    );
  };
}

export function useCreateSecurityMutation() {
  const queryClient = useQueryClient();
  const notifyError = useNotifyError();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: (security: NewSecurity): Promise<SecurityEntity['id']> =>
      send('security-create', security),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: investmentQueries.securities(),
      }),
    onError: error => notifyError(t('Could not add the security.'), error),
  });
}

export function useUpdateSecurityMutation() {
  const queryClient = useQueryClient();
  const notifyError = useNotifyError();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: (
      security: Pick<SecurityEntity, 'id'> & Partial<NewSecurity>,
    ): Promise<void> => send('security-update', security),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: investmentQueries.all() }),
    onError: error => notifyError(t('Could not update the security.'), error),
  });
}

export function useSetSecurityPriceMutation() {
  const queryClient = useQueryClient();
  const notifyError = useNotifyError();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: (price: {
      securityId: SecurityEntity['id'];
      date: string;
      close: number;
    }): Promise<void> => send('security-price-set', price),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: investmentQueries.valuations(),
      }),
    onError: error => notifyError(t('Could not save the price.'), error),
  });
}

export function useDeleteSecurityPriceMutation() {
  const queryClient = useQueryClient();
  const notifyError = useNotifyError();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: (id: string): Promise<void> =>
      send('security-price-delete', { id }),
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: investmentQueries.valuations(),
      }),
    onError: error => notifyError(t('Could not delete the price.'), error),
  });
}

export function useUpdatePricesMutation() {
  const queryClient = useQueryClient();
  const dispatch = useDispatch();
  const notifyError = useNotifyError();
  const { t } = useTranslation();
  return useMutation({
    mutationFn: (options: {
      securityIds?: string[];
      force?: boolean;
    }): Promise<PriceUpdateResult> =>
      send('investments-update-prices', options),
    onSuccess: (result, options) => {
      void queryClient.invalidateQueries({
        queryKey: investmentQueries.valuations(),
      });
      if (!options.force) {
        return;
      }
      if (!result.serverAvailable) {
        notifyError(
          t('Prices can only be downloaded when a sync server is set up.'),
        );
      } else if (result.errors.length > 0) {
        notifyError(
          t('Some prices could not be downloaded: {{symbols}}', {
            symbols: result.errors.map(e => e.symbol).join(', '),
          }),
        );
      } else {
        dispatch(
          addNotification({
            notification: {
              id: uuidv4(),
              type: 'message',
              message: t('Prices are up to date.'),
            },
          }),
        );
      }
    },
    onError: error => notifyError(t('Could not download prices.'), error),
  });
}
