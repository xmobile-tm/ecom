import {
  MASTER_SWITCHES,
  SETTING_PAIRS,
  SETTING_ROWS,
  type SettingKey,
} from '@/pages/lib/mascot/settings';
import { z } from 'zod';

/**
 * The strict check for saving, used by the API and the admin page. Never import
 * it from Max's own code: it would bring Zod into his download.
 */
export const mascotSettingsSchema = z
  .object(
    Object.fromEntries(
      SETTING_ROWS.map(({ key, min, max }) => [
        key,
        z.number().min(min).max(max),
      ]),
    ) as Record<SettingKey, z.ZodNumber>,
  )
  .strict()
  .superRefine((settings, ctx) => {
    SETTING_PAIRS.forEach(([low, high]) => {
      if (settings[low] > settings[high]) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: `${low} must not be above ${high}`,
          path: [low],
        });
      }
    });
  });

export const masterSwitchSchema = z.enum(MASTER_SWITCHES);
