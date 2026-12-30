import {
  AUTH_REFRESH_COOKIE_NAME,
  SIGNED_OUT_STORAGE_KEY,
} from '@/pages/lib/constants';
import { useWebViewSync } from '@/pages/lib/hooks/useWebViewSync';
import { clearClientCache } from '@/pages/lib/signOut';
import {
  ProtectedUser,
  ResponseApi,
  UserContextProps,
} from '@/pages/lib/types';
import { getCookie } from '@/pages/lib/utils';
import { User } from '@prisma/client';
import {
  ReactNode,
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';

const UserContext = createContext<UserContextProps>({
  user: undefined,
  setUser: () => undefined,
  accessToken: undefined,
  setAccessToken: () => undefined,
  isLoading: true,
});

export const useUserContext = () => useContext(UserContext);

export default function UserContextProvider({
  children,
}: {
  children: ReactNode;
}) {
  const [user, setUser] = useState<ProtectedUser>();
  const [accessToken, setAccessToken] = useState<string>();
  const [isLoading, setIsLoading] = useState(true);
  const [initialCartCount, setInitialCartCount] = useState<number>();
  const [initialFavoriteIds, setInitialFavoriteIds] = useState<string[]>();

  useEffect(() => {
    if (getCookie(AUTH_REFRESH_COOKIE_NAME) != null) {
      (async () => {
        try {
          const response: ResponseApi<{
            accessToken: string;
            user: User;
            cartCount?: number;
            favoriteProductIds?: string[];
          }> = await (
            await fetch('/api/user', {
              method: 'GET',
              headers: {
                'Content-Type': 'application/json',
              },
              credentials: 'include',
            })
          ).json();
          if (response.success && response.data) {
            const {
              accessToken: fetchedAccessToken,
              user: fetchedUser,
              cartCount,
              favoriteProductIds,
            } = response.data;
            setAccessToken(fetchedAccessToken);
            setUser(fetchedUser);
            setInitialCartCount(cartCount);
            setInitialFavoriteIds(favoriteProductIds);
          }
        } catch (error) {
          console.error(error);
        } finally {
          setIsLoading(false);
        }
      })();
    } else {
      setIsLoading(false);
    }
  }, []);

  // Signing out in another tab ends this tab's session too.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== SIGNED_OUT_STORAGE_KEY) return;
      // Someone has already signed back in: keep what is on screen.
      if (getCookie(AUTH_REFRESH_COOKIE_NAME) != null) return;
      setUser(undefined);
      setAccessToken(undefined);
      setInitialCartCount(undefined);
      setInitialFavoriteIds(undefined);
      // After the re-render, so nothing refetches with the old token.
      setTimeout(clearClientCache, 0);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  useWebViewSync(user, accessToken);

  const userContextState = useMemo(() => {
    return {
      user,
      setUser,
      accessToken,
      setAccessToken,
      isLoading,
      initialCartCount,
      initialFavoriteIds,
    } as UserContextProps;
  }, [
    user,
    setUser,
    accessToken,
    setAccessToken,
    isLoading,
    initialCartCount,
    initialFavoriteIds,
  ]);
  return (
    <UserContext.Provider value={userContextState}>
      {children}
    </UserContext.Provider>
  );
}
