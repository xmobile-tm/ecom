import {
  canMascotAppear,
  useMascotSettings,
  useReducedMotion,
} from '@/pages/lib/mascot/useMascotSettings';
import { useUserContext } from '@/pages/lib/UserContext';
import { useEffect } from 'react';

const KEY = 'mascotRow';

function wasShown(): boolean {
  try {
    return localStorage.getItem(KEY) === 'true';
  } catch {
    // Storage is blocked: the row then waits for the answer.
    return false;
  }
}

function remember(shown: boolean) {
  try {
    if (shown) localStorage.setItem(KEY, 'true');
    else localStorage.removeItem(KEY);
  } catch {
    // Only a hint for the next visit.
  }
}

/**
 * Whether the profile page shows the switch for Max. Not when he can't appear
 * on this device anyway: the switch would do nothing.
 *
 * Until the owner's settings are here it goes by the last visit. On a slow
 * connection the row would otherwise come in late, and push what is below it
 * away from under a finger.
 */
export function useMascotRow(): boolean {
  const { user, isLoading } = useUserContext();
  const reducedMotion = useReducedMotion();
  const config = useMascotSettings(!reducedMotion);
  const canAppear = canMascotAppear(config, user?.grade);
  // While the account is loading, staff look like guests.
  const known = config != null && !isLoading;

  useEffect(() => {
    if (known) remember(canAppear);
  }, [known, canAppear]);

  if (reducedMotion) return false;
  return config ? canAppear : wasShown();
}
