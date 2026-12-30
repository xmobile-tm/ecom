import { useFetchWithCreds } from '@/pages/lib/fetch';
import { useUserContext } from '@/pages/lib/UserContext';
import { chatBubbleOut, chatMeta, ink, navy } from '@/styles/theme';
import { Box, Button, TextField, Typography } from '@mui/material';
import { ThumbsDown, ThumbsUp } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';

const COMMENT_MAX_LENGTH = 1000;

/**
 * Asks a customer to rate the chat staff last closed, one tap first and a
 * comment after. Shows nothing when there is no such chat, or it was rated.
 */
export default function ChatRatingCard() {
  const t = useTranslations();
  const { accessToken } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();
  const fetchRef = useRef(fetchWithCreds);
  fetchRef.current = fetchWithCreds;
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [good, setGood] = useState<boolean | null>(null);
  const [comment, setComment] = useState('');
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (!accessToken) return undefined;
    let cancelled = false;
    fetchRef
      .current<{ sessionId: string | null }>({
        accessToken,
        path: '/api/chat/rating',
        method: 'GET',
      })
      .then((res) => {
        if (!cancelled) setSessionId(res?.data?.sessionId ?? null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [accessToken]);

  if (!sessionId) return null;

  const save = async (value: boolean, text?: string) => {
    try {
      const res = await fetchWithCreds({
        accessToken,
        path: '/api/chat/rating',
        method: 'POST',
        body: { sessionId, good: value, ...(text ? { comment: text } : {}) },
      });
      return Boolean(res?.success);
    } catch {
      return false;
    }
  };

  const rate = async (value: boolean) => {
    setGood(value);
    if (!(await save(value))) setGood(null);
  };

  const sendComment = async () => {
    if (good === null) return;
    if (!comment.trim() || (await save(good, comment.trim()))) setDone(true);
  };

  return (
    <Box
      sx={{
        width: '100%',
        maxWidth: 360,
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: '10px',
        py: '8px',
      }}
    >
      <Typography
        role="status"
        align="center"
        sx={{ fontSize: '15px', fontWeight: 600, color: ink }}
      >
        {t(good === null ? 'chatRateQuestion' : 'chatRateThanks')}
      </Typography>
      {!done && (
        <Box sx={{ display: 'flex', gap: '10px' }}>
          {[
            { value: true, label: t('chatRateGood'), Icon: ThumbsUp },
            { value: false, label: t('chatRateBad'), Icon: ThumbsDown },
          ].map(({ value, label, Icon }) => (
            <Button
              key={label}
              onClick={() => rate(value)}
              aria-pressed={good === value}
              startIcon={<Icon size={18} aria-hidden="true" />}
              sx={{
                minHeight: 44,
                px: '18px',
                borderRadius: '999px',
                textTransform: 'none',
                fontSize: '14px',
                fontWeight: 600,
                color: good === value ? '#fff' : navy,
                backgroundColor: good === value ? navy : chatBubbleOut,
                '&:hover': {
                  backgroundColor: good === value ? navy : '#d6d2f2',
                },
              }}
            >
              {label}
            </Button>
          ))}
        </Box>
      )}
      {good !== null && !done && (
        <Box sx={{ width: '100%', display: 'flex', gap: '8px' }}>
          <TextField
            fullWidth
            multiline
            maxRows={3}
            size="small"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder={t('chatRateComment')}
            inputProps={{
              maxLength: COMMENT_MAX_LENGTH,
              'aria-label': t('chatRateComment'),
            }}
            sx={{
              '& .MuiInputBase-root': { backgroundColor: '#fff' },
              '& .MuiInputBase-input': { fontSize: '16px' },
            }}
          />
          <Button
            onClick={sendComment}
            sx={{
              minHeight: 44,
              textTransform: 'none',
              fontWeight: 600,
              color: comment.trim() ? navy : chatMeta,
            }}
          >
            {t(comment.trim() ? 'chatSend' : 'close')}
          </Button>
        </Box>
      )}
    </Box>
  );
}
