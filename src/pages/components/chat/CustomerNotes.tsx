import { isSuperuserGrade } from '@/lib/roles';
import { formatLastActiveDate } from '@/pages/lib/chatFormat';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import type { CustomerNoteInfo } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import { chatError, chatMeta, fill, hairline, ink, navy } from '@/styles/theme';
import { Box, Button, IconButton, TextField, Typography } from '@mui/material';
import { Trash2 } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';

const NOTE_MAX_LENGTH = 1000;
const PATH = '/api/chat/notes';

/** Staff-only notes about one customer. */
export default function CustomerNotes({ customerId }: { customerId: string }) {
  const t = useTranslations();
  const locale = useLocale();
  const { user, accessToken } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();
  const fetchRef = useRef(fetchWithCreds);
  fetchRef.current = fetchWithCreds;
  const [notes, setNotes] = useState<CustomerNoteInfo[]>([]);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(false);

  const request = useCallback(
    async <T,>(
      method: 'GET' | 'POST' | 'DELETE',
      body?: object,
      query = '',
    ): Promise<T | undefined> => {
      setFailed(false);
      try {
        const res = await fetchRef.current<T>({
          accessToken,
          path: `${PATH}${query}`,
          method,
          body,
        });
        if (res?.success) return (res.data ?? true) as T;
      } catch (error) {
        console.error('Customer notes request failed:', error);
      }
      setFailed(true);
      return undefined;
    },
    [accessToken],
  );

  useEffect(() => {
    let cancelled = false;
    setNotes([]);
    request<CustomerNoteInfo[]>(
      'GET',
      undefined,
      `?customerId=${encodeURIComponent(customerId)}`,
    ).then((data) => {
      if (!cancelled && Array.isArray(data)) setNotes(data);
    });
    return () => {
      cancelled = true;
    };
  }, [customerId, request]);

  const add = async () => {
    const content = draft.trim();
    if (!content || saving) return;
    setSaving(true);
    const note = await request<CustomerNoteInfo>('POST', {
      customerId,
      content,
    });
    setSaving(false);
    if (!note) return;
    setNotes((prev) => [note, ...prev]);
    setDraft('');
  };

  const remove = async (id: string) => {
    if (await request('DELETE', { id })) {
      setNotes((prev) => prev.filter((note) => note.id !== id));
    }
  };

  return (
    <Box
      component="section"
      sx={{ pb: '14px', mb: '14px', borderBottom: `1px solid ${hairline}` }}
    >
      <Typography sx={{ fontSize: '14px', fontWeight: 600, color: ink }}>
        {t('notes')}
      </Typography>
      <Typography sx={{ fontSize: '12px', color: chatMeta, mb: '8px' }}>
        {t('customerNotesHint')}
      </Typography>
      <TextField
        fullWidth
        multiline
        maxRows={4}
        size="small"
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        placeholder={t('customerNoteAdd')}
        inputProps={{
          maxLength: NOTE_MAX_LENGTH,
          'aria-label': t('customerNoteAdd'),
        }}
        sx={{ '& .MuiInputBase-input': { fontSize: '16px' } }}
      />
      {draft.trim() && (
        <Button
          onClick={add}
          disabled={saving}
          sx={{
            minHeight: 44,
            textTransform: 'none',
            fontWeight: 600,
            color: navy,
          }}
        >
          {t('save')}
        </Button>
      )}
      {failed && (
        <Typography
          role="alert"
          sx={{ mt: '6px', fontSize: '13px', color: chatError }}
        >
          {t('serverError')}
        </Typography>
      )}
      {notes.map((note) => (
        <Box
          key={note.id}
          sx={{
            display: 'flex',
            alignItems: 'flex-start',
            mt: '8px',
            pl: '10px',
            py: '6px',
            borderRadius: '8px',
            backgroundColor: fill,
          }}
        >
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Typography
              sx={{
                fontSize: '14px',
                color: ink,
                whiteSpace: 'pre-wrap',
                overflowWrap: 'anywhere',
              }}
            >
              {note.content}
            </Typography>
            <Typography sx={{ fontSize: '12px', color: chatMeta }}>
              {[
                note.authorName,
                formatLastActiveDate(note.createdAt as string, locale),
              ]
                .filter(Boolean)
                .join(' · ')}
            </Typography>
          </Box>
          {(note.authorId === user?.id || isSuperuserGrade(user?.grade)) && (
            <IconButton
              aria-label={t('delete')}
              onClick={() => remove(note.id)}
              sx={{ width: 40, height: 40, color: chatMeta }}
            >
              <Trash2 size={16} aria-hidden="true" />
            </IconButton>
          )}
        </Box>
      ))}
    </Box>
  );
}
