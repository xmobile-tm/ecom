import dbClient from '@/lib/dbClient';

import type { SharedReads } from './types';

export const readTmtRates: SharedReads['tmtRates'] = () =>
  dbClient.dollarRate.findMany({ where: { currency: 'TMT' } });

/**
 * For going over many suggestions in one request: the rate table is read the
 * first time it is needed, then reused. Never keep one between requests.
 */
export function sharedReads(): SharedReads {
  let rates: ReturnType<SharedReads['tmtRates']> | undefined;
  return {
    tmtRates: () => {
      rates ??= readTmtRates();
      return rates;
    },
  };
}
