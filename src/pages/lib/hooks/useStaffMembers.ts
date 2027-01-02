import BASE_URL from '@/lib/ApiEndpoints';
import type { MentionPerson } from '@/lib/chatMentions';
import { isStaffGrade } from '@/lib/roles';
import type { ResponseApi } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import { useEffect, useRef, useState } from 'react';

const CACHE_MS = 5 * 60_000;
const NOBODY: MentionPerson[] = [];

let cache: { userId: string; at: number; members: MentionPerson[] } | null =
  null;

export function resetStaffMembersCacheForTests(): void {
  cache = null;
}

/** All current staff, the viewer included. Only asks the server for staff. */
export function useStaffMembers(enabled: boolean): MentionPerson[] {
  const { user, accessToken } = useUserContext();
  const userId = user?.id;
  const active = enabled && isStaffGrade(user?.grade) && Boolean(accessToken);
  const tokenRef = useRef(accessToken);
  tokenRef.current = accessToken;
  const [members, setMembers] = useState<MentionPerson[]>(
    cache && cache.userId === userId ? cache.members : NOBODY,
  );

  useEffect(() => {
    if (!active || !userId) return undefined;
    if (cache?.userId === userId && Date.now() - cache.at < CACHE_MS) {
      setMembers(cache.members);
      return undefined;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(`${BASE_URL}/api/chat/staff`, {
          headers: { Authorization: `Bearer ${tokenRef.current}` },
        });
        const body: ResponseApi<MentionPerson[]> = await res.json();
        if (cancelled || !body?.success || !Array.isArray(body.data)) return;
        cache = { userId, at: Date.now(), members: body.data };
        setMembers(body.data);
      } catch (error) {
        console.error('Failed to load staff members:', error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [active, userId]);

  return active ? members : NOBODY;
}
