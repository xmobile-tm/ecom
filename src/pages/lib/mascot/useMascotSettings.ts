import {
  STARTING_SETTINGS,
  STARTING_SWITCH,
  type MascotSettings,
  type MasterSwitch,
} from '@/pages/lib/mascot/settings';

export interface MascotConfig {
  /** Who may see him. */
  master: MasterSwitch;
  settings: Readonly<MascotSettings>;
}

const STARTING: MascotConfig = {
  master: STARTING_SWITCH,
  settings: STARTING_SETTINGS,
};

/**
 * The owner's settings for Max, or null while they are not known, which keeps
 * him hidden. `wanted` is false until every check that needs no network has
 * passed. The same object must come back every time, as a new one restarts him.
 *
 * For now these are the starting values. The request for the saved ones goes
 * here, and then `settings.ts` should no longer be imported (only its types):
 * this file is in the bundle of every page.
 */
export function useMascotSettings(wanted: boolean): MascotConfig | null {
  return wanted ? STARTING : null;
}
