import { isStaffGrade } from '@/lib/roles';
import {
  isWaitingRef,
  readWaitingImage,
  waitingRefOwner,
} from '@/lib/suggestions/waitingImageFiles';
import addCors from '@/pages/api/utils/addCors';
import { requireSuggesterBearerAuth } from '@/pages/api/utils/staffAuth';
import type { ResponseApi } from '@/pages/lib/types';
import type { NextApiRequest, NextApiResponse } from 'next';

const filepath = 'src/pages/api/approvals/image.page.ts';

// `?ref=waiting:…[&preview=1]`: a picture still waiting for approval, for
// Admins and the Helper who uploaded it. It takes a Bearer token (never the
// refresh cookie alone), so the screen fetches it as a blob.
export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse<ResponseApi | Buffer>,
) {
  addCors(res);
  // Every refusal stays out of caches; a served picture overrides this below.
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method !== 'GET') {
    return res
      .status(405)
      .json({ success: false, message: 'Method not allowed' });
  }
  const notFound = () =>
    res.status(404).json({ success: false, message: 'Image not found' });
  try {
    const actor = await requireSuggesterBearerAuth(
      req,
      res as NextApiResponse<ResponseApi>,
    );
    if (!actor) return undefined;

    const { ref, preview } = req.query;
    if (!isWaitingRef(ref)) {
      return res
        .status(400)
        .json({ success: false, message: 'Invalid request' });
    }
    // Another Helper's picture is answered like one that does not exist.
    if (!isStaffGrade(actor.grade) && waitingRefOwner(ref) !== actor.userId) {
      return notFound();
    }
    const picture = await readWaitingImage(ref, { preview: preview === '1' });
    if (!picture) return notFound();

    res.setHeader('Content-Type', picture.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // The file under a ref never changes; only this browser may keep it.
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.setHeader('Vary', 'Authorization');
    return res.status(200).send(picture.buffer);
  } catch (error) {
    console.error(filepath, error);
    return res
      .status(500)
      .json({ success: false, message: 'Failed to load the image' });
  }
}

// A picture may be larger than the 4 MB Next warns about.
export const config = { api: { responseLimit: '12mb' } };
