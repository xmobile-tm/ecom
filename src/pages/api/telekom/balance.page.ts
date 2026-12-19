import { saveTelekomBalance } from '@/lib/telekom';
import { ResponseApi } from '@/pages/lib/types';
import addCors from '@/pages/api/utils/addCors';
import { createHash, timingSafeEqual } from 'crypto';
import { NextApiRequest, NextApiResponse } from 'next';
import { z } from 'zod';

const filepath = 'src/pages/api/telekom/balance.page.ts';

const BodySchema = z.object({
  balance: z.number().finite().min(-1_000_000).max(1_000_000_000),
});

// Hash both sides so the comparison is constant-time whatever the lengths.
function secretMatches(header: string | undefined): boolean {
  const secret = process.env.TELEKOM_BALANCE_PUSH_SECRET;
  if (!secret || !header?.startsWith('Bearer ')) return false;
  const digest = (v: string) => createHash('sha256').update(v).digest();
  return timingSafeEqual(
    digest(header.slice('Bearer '.length)),
    digest(secret),
  );
}

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<ResponseApi>,
) {
  addCors(res);
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST, OPTIONS');
    return res
      .status(405)
      .json({ success: false, message: 'Method not allowed' });
  }

  if (!secretMatches(req.headers.authorization)) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }

  const parsed = BodySchema.safeParse(req.body);
  if (!parsed.success) {
    return res
      .status(400)
      .json({ success: false, message: 'balance must be a number' });
  }

  try {
    // The server's clock, not the laptop's: staleness is judged against it.
    const report = await saveTelekomBalance(parsed.data.balance);
    return res.status(200).json({
      success: true,
      message: 'Balance saved',
      data: { balance: report.balance, reportedAt: report.reportedAt },
    });
  } catch (error) {
    console.error(`${filepath} POST:`, error);
    return res
      .status(500)
      .json({ success: false, message: 'Internal server error' });
  }
}
