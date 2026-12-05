import { useEffect, useEffectEvent } from 'react';

import * as monthUtils from '@actual-app/core/shared/months';

import { useFeatureFlag } from '#hooks/useFeatureFlag';
import { useLocalPref } from '#hooks/useLocalPref';
import { useSyncServerStatus } from '#hooks/useSyncServerStatus';
import { useUpdatePricesMutation } from '#investments';

// Prices are end-of-day, so checking a few times a day is plenty; the check
// itself is cheap because it only compares dates.
const CHECK_INTERVAL_MS = 30 * 60 * 1000;

/**
 * Downloads security prices once a day per device, when investment tracking
 * is on and the sync server is reachable. Each update backfills the days
 * since the last stored price, so a device that was off for a week catches up.
 */
export function useAutomaticPriceUpdate() {
  const isEnabled = useFeatureFlag('investmentTracking');
  const serverStatus = useSyncServerStatus();
  const [lastUpdate, setLastUpdate] = useLocalPref(
    'investments.lastPriceUpdate',
  );
  const updatePrices = useUpdatePricesMutation();

  const canUpdate = isEnabled && serverStatus === 'online';

  const checkAndUpdate = useEffectEvent(() => {
    const today = monthUtils.currentDay();
    if (updatePrices.isPending || lastUpdate === today) {
      return;
    }
    // Only a reachable price server counts as done for the day; a symbol
    // the provider rejects is reported and not retried until tomorrow
    updatePrices.mutate(
      {},
      {
        onSuccess: result => {
          if (result.serverAvailable) {
            setLastUpdate(today);
          }
        },
      },
    );
  });

  useEffect(() => {
    if (!canUpdate) {
      return;
    }
    checkAndUpdate();
    const timer = setInterval(() => checkAndUpdate(), CHECK_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [canUpdate]);
}
