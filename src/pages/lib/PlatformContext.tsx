import { useTheme } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';
import {
  createContext,
  ReactNode,
  startTransition,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';

export type Platform = 'mobile' | 'web';

interface PlatformContextType {
  platform: Platform;
}

const PlatformContext = createContext<PlatformContextType | undefined>(
  undefined,
);

export default function PlatformContextProvider({
  children,
}: {
  children: ReactNode;
}) {
  const theme = useTheme();
  const isMobileQuery = useMediaQuery(theme.breakpoints.down('md'));
  const [platform, setPlatform] = useState<Platform>('web');

  useEffect(() => {
    startTransition(() => {
      setPlatform(isMobileQuery ? 'mobile' : 'web');
    });
  }, [isMobileQuery]);

  const value = useMemo(() => ({ platform }), [platform]);

  return (
    <PlatformContext.Provider value={value}>
      {children}
    </PlatformContext.Provider>
  );
}

export const usePlatform = (): Platform => {
  const context = useContext(PlatformContext);
  if (!context) {
    if (process.env.NODE_ENV !== 'production') {
      throw new Error(
        'usePlatform must be used within <PlatformContextProvider />',
      );
    }
    return 'web';
  }
  return context.platform;
};

/**
 * Whether the platform is known rather than guessed. Every page starts out as
 * 'web', and a phone turns 'mobile' only after hydration, so anything the web
 * layout does on its own (like loading a feed) must wait for this, or phones
 * would do it too.
 */
export const usePlatformSettled = (): boolean => {
  const platform = usePlatform();
  const theme = useTheme();
  // false on the server and while hydrating, unlike a `down('md')` query,
  // whose false there reads as "desktop".
  const isDesktop = useMediaQuery(theme.breakpoints.up('md'));
  return platform === 'mobile' || isDesktop;
};
