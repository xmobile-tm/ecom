import dbClient from '@/lib/dbClient';
import addCors from '@/pages/api/utils/addCors';
import { requireSuperuserBearerAuth } from '@/pages/api/utils/staffAuth';
import { completeSettings, completeSwitch } from '@/pages/lib/mascot/settings';
import {
  masterSwitchSchema,
  mascotSettingsSchema,
} from '@/pages/lib/mascot/settingsSchema';
import type { MascotConfig } from '@/pages/lib/mascot/useMascotSettings';
import type { ResponseApi } from '@/pages/lib/types';
import type { NextApiRequest, NextApiResponse } from 'next';
import { z } from 'zod';

const filepath = 'src/pages/api/mascot-config.page.ts';

const BodySchema = z
  .object({ master: masterSwitchSchema, settings: mascotSettingsSchema })
  .strict();

function describeIssue({ path, message }: z.ZodIssue) {
  return path.length > 0 ? `${path.join('.')}: ${message}` : message;
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<ResponseApi<MascotConfig>>,
) {
  addCors(res);

  // Every shop page asks for this, so it looks at no token (an expired one must
  // not fail it) and never writes.
  if (req.method === 'GET') {
    try {
      const saved = await dbClient.mascotConfig.findUnique({
        where: { id: 1 },
      });
      return res.status(200).json({
        success: true,
        message: 'Mascot settings',
        data: {
          master: completeSwitch(saved?.master),
          settings: completeSettings(saved?.settings),
        },
      });
    } catch (error) {
      console.error(`${filepath} GET:`, error);
      return res
        .status(500)
        .json({ success: false, message: 'Internal server error' });
    }
  }

  if (req.method === 'PUT') {
    if (!(await requireSuperuserBearerAuth(req, res))) return undefined;

    const body = BodySchema.safeParse(req.body);
    if (!body.success) {
      return res.status(400).json({
        success: false,
        message: `Validation error: ${describeIssue(body.error.issues[0])}`,
      });
    }

    try {
      // Without strict TypeScript, Zod types every key as optional.
      const { master, settings } = body.data as MascotConfig;
      await dbClient.mascotConfig.upsert({
        where: { id: 1 },
        update: { master, settings },
        create: { id: 1, master, settings },
      });
      return res.status(200).json({
        success: true,
        message: 'Mascot settings saved',
        data: { master, settings },
      });
    } catch (error) {
      console.error(`${filepath} PUT:`, error);
      return res
        .status(500)
        .json({ success: false, message: 'Internal server error' });
    }
  }

  return res
    .status(405)
    .json({ success: false, message: 'Method not allowed' });
}
