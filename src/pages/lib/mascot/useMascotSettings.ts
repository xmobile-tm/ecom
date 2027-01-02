import { isStaffGrade } from '@/lib/roles';
// Only types: this file is in the bundle of every page.
import type { MascotSettings, MasterSwitch } from '@/pages/lib/mascot/settings';
import useMediaQuery from '@mui/material/useMediaQuery';
import { useRouter } from 'next/router';
import { useEffect, useState } from 'react';

export interface MascotConfig {
  /** Who may see him. */
  master: MasterSwitch;
  settings: Readonly<MascotSettings>;
}

const SWITCHES: readonly MasterSwitch[] = ['off', 'staff', 'on'];

/** The server already completed the values, so this only checks the shape. */
function isConfig(data: any): data is MascotConfig {
  return (
    SWITCHES.includes(data?.master) &&
    typeof data.settings?.minMemory === 'number' &&
    Object.values(data.settings).every((value) => typeof value === 'number')
  );
}

/** Null when anything goes wrong. He is an extra, so nobody is told. */
async function request(): Promise<MascotConfig | null> {
  try {
    // A copy kept by the browser would hold back the owner's changes.
    const response = await fetch('/api/mascot-config', { cache: 'no-store' });
    if (!response.ok) return null;
    const body = await response.json();
    return body?.success === true && isConfig(body.data) ? body.data : null;
  } catch {
    return null;
  }
}

/** One request per page load, shared by everybody who asks. */
let answer: Promise<MascotConfig | null> | undefined;

/** A failed request is forgotten, so that the next one to ask tries again. */
function ask(): Promise<MascotConfig | null> {
  answer ??= request().then((config) => {
    if (!config) answer = undefined;
    return config;
  });
  return answer;
}

/**
 * The owner's settings for Max, or null while they are not known or when they
 * couldn't be loaded, which keeps him hidden. They are requested as soon as
 * `wanted` is true, so first do every check that needs no network. If that
 * fails, the next page tries again. The same object comes back every time, as a
 * new one would restart him.
 */
export function useMascotSettings(wanted: boolean): MascotConfig | null {
  const { asPath } = useRouter();
  const [config, setConfig] = useState<MascotConfig | null>(null);
  useEffect(() => {
    if (!wanted) return undefined;
    let left = false;
    ask().then((loaded) => {
      if (!left) setConfig(loaded);
    });
    return () => {
      left = true;
    };
  }, [wanted, asPath]);
  return wanted ? config : null;
}

/**
 * Whether the device asks for less motion, which always keeps him hidden. Also
 * true until the browser has told.
 */
export const useReducedMotion = () =>
  useMediaQuery('(prefers-reduced-motion: reduce)', { defaultMatches: true });

/** Whether this person could see Max on this device. Only in the browser. */
export function canMascotAppear(
  config: MascotConfig | null,
  grade: string | null | undefined,
): boolean {
  if (!config) return false;
  const { master, settings } = config;
  if (master !== 'on' && !(master === 'staff' && isStaffGrade(grade))) {
    return false;
  }
  // Only some browsers tell their memory; he is shown when they don't.
  const { deviceMemory } = navigator as Navigator & { deviceMemory?: number };
  return deviceMemory == null || deviceMemory >= settings.minMemory;
}
