import type {
  ApprovalPicture,
  ApprovalPictures as PictureLists,
} from '@/lib/suggestions/apiTypes';
import { useFetchBlobWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import BrokenImageOutlinedIcon from '@mui/icons-material/BrokenImageOutlined';
import { Box, Chip, CircularProgress, Stack, Typography } from '@mui/material';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';

const SIZE = 96;

const CHANGE_KEYS = {
  added: 'approvalPictureAdded',
  removed: 'approvalPictureRemoved',
  moved: 'approvalPictureMoved',
} as const;

const CHANGE_COLORS = {
  added: 'success',
  removed: 'error',
  moved: 'info',
} as const;

/**
 * The address to show: the picture's own, or an object URL of the file fetched
 * with the token. `null` when it cannot be had, `undefined` while loading.
 */
function usePictureSrc({
  url,
  needsAuth,
}: ApprovalPicture): string | null | undefined {
  const { accessToken } = useUserContext();
  const fetchBlob = useFetchBlobWithCreds();
  // Read through refs: a refreshed token must not load the picture again.
  const tokenRef = useRef(accessToken);
  tokenRef.current = accessToken;
  const fetchRef = useRef(fetchBlob);
  fetchRef.current = fetchBlob;
  const [loaded, setLoaded] = useState<{ url: string; src: string | null }>();
  const signedIn = !!accessToken;

  useEffect(() => {
    if (!url || !needsAuth || !signedIn) return undefined;
    let gone = false;
    let objectUrl: string | undefined;
    (async () => {
      try {
        const blob = await fetchRef.current({
          accessToken: tokenRef.current!,
          path: url,
        });
        // An answer arriving too late makes no object URL at all.
        if (gone) return;
        objectUrl = URL.createObjectURL(blob);
        setLoaded({ url, src: objectUrl });
      } catch {
        if (!gone) setLoaded({ url, src: null });
      }
    })();
    return () => {
      gone = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setLoaded(undefined);
    };
  }, [url, needsAuth, signedIn]);

  if (!url) return null;
  if (!needsAuth) return url;
  return loaded?.url === url ? loaded.src : undefined;
}

function Tile({ picture }: { picture: ApprovalPicture }) {
  const t = useTranslations();
  const src = usePictureSrc(picture);
  const [brokenSrc, setBrokenSrc] = useState<string>();
  const unavailable = src === null || (!!src && src === brokenSrc);
  const { change, main } = picture;

  return (
    <Stack spacing={0.5} alignItems="center" sx={{ width: SIZE }}>
      <Box
        sx={{
          width: SIZE,
          height: SIZE,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'column',
          border: 2,
          borderColor:
            change === 'kept' ? 'divider' : `${CHANGE_COLORS[change]}.main`,
          borderRadius: 2,
          overflow: 'hidden',
          textAlign: 'center',
        }}
      >
        {unavailable && (
          <>
            <BrokenImageOutlinedIcon color="disabled" />
            <Typography
              variant="caption"
              color="text.secondary"
              lineHeight={1.2}
            >
              {t('approvalPictureUnavailable')}
            </Typography>
          </>
        )}
        {!unavailable && !src && <CircularProgress size={24} />}
        {!unavailable && src && (
          <Box
            component="img"
            src={src}
            alt=""
            loading="lazy"
            onError={() => setBrokenSrc(src)}
            sx={{
              width: '100%',
              height: '100%',
              objectFit: 'contain',
              opacity: change === 'removed' ? 0.5 : 1,
            }}
          />
        )}
      </Box>
      {main && <Chip size="small" label={t('approvalPictureMain')} />}
      {change !== 'kept' && (
        <Chip
          size="small"
          variant="outlined"
          color={CHANGE_COLORS[change]}
          label={t(CHANGE_KEYS[change])}
        />
      )}
    </Stack>
  );
}

function Pictures({ list }: { list: ApprovalPicture[] }) {
  return (
    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
      {list.map((picture, index) => (
        // A list may hold one stored value twice.
        // eslint-disable-next-line react/no-array-index-key
        <Tile key={`${index}:${picture.key}`} picture={picture} />
      ))}
    </Box>
  );
}

export type ApprovalPicturesProps = {
  pictures: PictureLists;
  /** Of a new thing: every picture is added, which needs no saying. */
  isNew?: boolean;
};

/**
 * One row of pictures as they will be, the removed ones at its end. Only a new
 * order, or something else live by now, needs the lists next to each other.
 */
export default function ApprovalPictures({
  pictures,
  isNew = false,
}: ApprovalPicturesProps) {
  const t = useTranslations();
  const { before, after, live } = pictures;
  if (!live && !after.some((picture) => picture.change === 'moved')) {
    const removed = before.filter((picture) => picture.change === 'removed');
    const shown = isNew
      ? after.map((picture) => ({ ...picture, change: 'kept' as const }))
      : after;
    return (
      <Box data-testid="approval-pictures">
        <Pictures
          list={[
            ...shown,
            ...removed.map((picture) => ({ ...picture, main: false })),
          ]}
        />
      </Box>
    );
  }
  const lists: [string, ApprovalPicture[]][] = [
    ['approvalPicturesBefore', before],
    ['approvalPicturesAfter', after],
    ...(live
      ? [['approvalPicturesLive', live] as [string, ApprovalPicture[]]]
      : []),
  ];

  return (
    <Stack spacing={1}>
      {lists.map(([title, list]) => (
        <Box key={title} data-testid={title}>
          <Typography variant="caption" color="text.secondary">
            {t(title)}
          </Typography>
          {list.length === 0 ? (
            <Typography variant="body2">{t('approvalPicturesNone')}</Typography>
          ) : (
            <Pictures list={list} />
          )}
        </Box>
      ))}
    </Stack>
  );
}
