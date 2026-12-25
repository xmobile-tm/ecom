import addCors from '@/pages/api/utils/addCors';
import { NextApiRequest, NextApiResponse } from 'next';

export default async function handler(_: NextApiRequest, res: NextApiResponse) {
  addCors(res);
  // The mobile app probes this to choose between the main address and the
  // relay: an answer must come from the server now, never from a cache.
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({ success: true, message: 'pong' });
}
