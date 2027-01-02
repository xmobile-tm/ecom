import { useEffect, useState } from 'react';

import { countUnsentEdits } from './store';

export function useUnsentPrices(open: boolean): number {
  const [count, setCount] = useState(0);

  useEffect(() => {
    if (!open) {
      setCount(0);
      return undefined;
    }

    let cancelled = false;
    countUnsentEdits()
      .then((n) => {
        if (!cancelled) setCount(n);
      })
      .catch(() => {
        if (!cancelled) setCount(0);
      });

    return () => {
      cancelled = true;
    };
  }, [open]);

  return open ? count : 0;
}
