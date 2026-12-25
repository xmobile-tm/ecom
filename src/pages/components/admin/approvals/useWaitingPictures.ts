import type { ApprovalPicture } from '@/lib/suggestions/apiTypes';
import { isHelperGrade } from '@/lib/roles';
import type { WaitingSuggestions } from '@/pages/components/admin/approvals/useWaitingSuggestions';
import { useFetchBlobWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { useEffect, useRef, useState } from 'react';

export type WaitingPicture = {
  /** The stored value, to send back as it is. Never show it. */
  stored: string;
  /** What to show; empty while loading or when it cannot be had. */
  src: string;
  unavailable: boolean;
};

const NO_PICTURES: ApprovalPicture[] = [];

/**
 * Object URLs of the pictures only a signed-in user may see, by their address.
 * `null` for one that could not be loaded. Revoked when the list changes.
 */
function usePrivateSources(pictures: ApprovalPicture[]) {
  const { accessToken } = useUserContext();
  const fetchBlob = useFetchBlobWithCreds();
  // Read through refs: a refreshed token must not load the pictures again.
  const latest = useRef({ accessToken, fetchBlob });
  latest.current = { accessToken, fetchBlob };
  const [sources, setSources] = useState<Record<string, string | null>>({});
  const paths = pictures
    .filter((picture) => picture.needsAuth && picture.url)
    .map((picture) => picture.url)
    .join('\n');

  useEffect(() => {
    if (!paths) return undefined;
    let gone = false;
    const made: string[] = [];
    paths.split('\n').forEach(async (path) => {
      let src: string | null = null;
      try {
        const blob = await latest.current.fetchBlob({
          accessToken: latest.current.accessToken!,
          path,
        });
        // An answer arriving too late makes no object URL at all.
        if (gone) return;
        src = URL.createObjectURL(blob);
        made.push(src);
      } catch {
        if (gone) return;
      }
      setSources((prev) => ({ ...prev, [path]: src }));
    });
    return () => {
      gone = true;
      made.forEach((url) => URL.revokeObjectURL(url));
      setSources({});
    };
  }, [paths]);

  return sources;
}

/**
 * The pictures a Helper has waiting for one product or category, for the edit
 * screen to show instead of the live ones. A screen that shows them sends
 * `imagesBase=suggestionId` with its save (see docs/api.md, "Product
 * pictures"). Admins never get any.
 *
 * `status` is `loading` until it is known whether there is such a list: keep
 * the picture controls away until it is `ready`.
 */
export default function useWaitingPictures({
  data,
  action,
  itemId,
}: {
  /** From `useWaitingSuggestions` of that item. */
  data: WaitingSuggestions;
  action: 'product.images' | 'category.images';
  /** Undefined for a thing being created, which has nothing waiting. */
  itemId: string | undefined;
}) {
  const { user } = useUserContext();
  const enabled = isHelperGrade(user?.grade) && !!itemId;
  const card = enabled
    ? data.cards.find(
        (c) => c.action === action && c.itemId === itemId && c.isMine,
      )
    : undefined;
  const after = card?.pictures?.after ?? NO_PICTURES;
  const sources = usePrivateSources(after);

  const pictures: WaitingPicture[] = after.map(({ key, url, needsAuth }) => {
    const src = needsAuth && url ? sources[url] : url;
    return { stored: key, src: src ?? '', unavailable: src === null };
  });

  let status: 'loading' | 'failed' | 'ready' = 'ready';
  if (enabled && !data.loaded) status = data.failed ? 'failed' : 'loading';

  return {
    /** Set when there is a waiting list; `pictures` is then what to show. */
    suggestionId: card?.id,
    pictures,
    status,
    retry: data.reload,
  };
}
