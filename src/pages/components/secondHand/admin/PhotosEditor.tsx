import { MAX_IMAGES } from '@/lib/secondHand/fields';
import { PRODUCT_IMAGE_FALLBACK } from '@/pages/lib/mediaUrls';
import { VisuallyHiddenInput } from '@/pages/lib/utils';
import { fontClassName, hairline, muted, navy, red } from '@/styles/theme';
import {
  Box,
  Button,
  CircularProgress,
  IconButton,
  Typography,
} from '@mui/material';
import { ChevronLeft, ChevronRight, Trash2, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import {
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction,
} from 'react';
import type { ListingPhoto } from './api';
import { shrinkPhoto } from './shrinkPhoto';

const ACCEPTED_PHOTO_TYPES =
  'image/jpeg,image/png,image/webp,image/heic,image/heif';

const moveItem = <T,>(list: T[], from: number, to: number): T[] => {
  const next = [...list];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
};

const revokeUrl = (url: string) => {
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    URL.revokeObjectURL(url);
  }
};

const tileButtonSx = {
  width: 44,
  height: 44,
  bgcolor: 'rgba(255, 255, 255, 0.92)',
  boxShadow: 1,
  '&:hover': { bgcolor: '#fff' },
  '&.Mui-disabled': { bgcolor: 'rgba(255, 255, 255, 0.65)', opacity: 0.5 },
};

export default function PhotosEditor({
  photos,
  onChange,
  disabled = false,
  onProcessingChange,
}: {
  photos: ListingPhoto[];
  onChange: Dispatch<SetStateAction<ListingPhoto[]>>;
  disabled?: boolean;
  onProcessingChange?: (processing: boolean) => void;
}) {
  const t = useTranslations();
  const [processing, setProcessing] = useState(false);
  const nextKey = useRef(0);
  const mountedRef = useRef(true);
  const liveObjectUrlsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    mountedRef.current = true;
    const liveUrls = liveObjectUrlsRef.current;
    return () => {
      mountedRef.current = false;
      liveUrls.forEach((url) => revokeUrl(url));
      liveUrls.clear();
    };
  }, []);

  const addFiles = async (fileList: FileList | null) => {
    const remaining = MAX_IMAGES - photos.length;
    if (remaining <= 0) return;

    const files = Array.from(fileList ?? [])
      .filter((file) => !file.type || file.type.startsWith('image/'))
      .slice(0, remaining);
    if (files.length === 0) return;

    setProcessing(true);
    onProcessingChange?.(true);
    try {
      for (let i = 0; i < files.length; i += 1) {
        const shrunk = await shrinkPhoto(files[i]);
        if (!mountedRef.current) return;

        nextKey.current += 1;
        const key = `file-${nextKey.current}`;
        const src = URL.createObjectURL(shrunk);
        liveObjectUrlsRef.current.add(src);

        onChange((prev) => {
          if (prev.length >= MAX_IMAGES) {
            revokeUrl(src);
            liveObjectUrlsRef.current.delete(src);
            return prev;
          }
          return [...prev, { key, kind: 'file', file: shrunk, src }];
        });
      }
    } finally {
      if (mountedRef.current) {
        setProcessing(false);
        onProcessingChange?.(false);
      }
    }
  };

  const removePhoto = (index: number) => {
    const target = photos[index];
    if (target?.kind === 'file') {
      revokeUrl(target.src);
      liveObjectUrlsRef.current.delete(target.src);
    }
    onChange((prev) => prev.filter((_, i) => i !== index));
  };

  const reorderPhoto = (from: number, to: number) => {
    if (from === to || to < 0 || to >= photos.length) return;
    onChange((prev) => moveItem(prev, from, to));
  };

  return (
    <Box className="flex flex-col gap-3">
      <Box className="flex flex-row items-center justify-between gap-2 flex-wrap">
        <Typography
          className={fontClassName.className}
          sx={{ fontSize: 14, fontWeight: 600 }}
        >
          {t('secondHandPhotos', { max: MAX_IMAGES })} ({photos.length}/
          {MAX_IMAGES})
        </Typography>
        <Button
          component="label"
          variant="outlined"
          disabled={disabled || processing || photos.length >= MAX_IMAGES}
          startIcon={
            processing ? (
              <CircularProgress size={18} color="inherit" />
            ) : (
              <Upload size={18} />
            )
          }
          className={fontClassName.className}
          sx={{
            textTransform: 'none',
            minHeight: 44,
            borderRadius: '10px',
            borderColor: navy,
            color: navy,
          }}
        >
          {t('secondHandAddPhotos')}
          <VisuallyHiddenInput
            type="file"
            accept={ACCEPTED_PHOTO_TYPES}
            multiple
            onChange={(event) => {
              const selected = event.target.files;
              addFiles(selected);
              event.target.value = '';
            }}
          />
        </Button>
      </Box>

      {photos.length === 0 ? (
        <Box
          sx={{
            border: `1.5px dashed ${hairline}`,
            borderRadius: '12px',
            py: 3,
            px: 2,
            textAlign: 'center',
          }}
        >
          <Typography
            className={fontClassName.className}
            sx={{ fontSize: 13, color: muted }}
          >
            {t('noProductImages')}
          </Typography>
        </Box>
      ) : (
        <Box
          sx={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(144px, 1fr))',
            gap: 1.5,
          }}
        >
          {photos.map((photo, index) => {
            const isCover = index === 0;
            return (
              <Box
                key={photo.key}
                sx={{
                  position: 'relative',
                  aspectRatio: '1 / 1',
                  borderRadius: '12px',
                  overflow: 'hidden',
                  border: '2px solid',
                  borderColor: isCover ? navy : hairline,
                  bgcolor: '#F5F5F8',
                }}
              >
                <Box
                  component="img"
                  src={photo.src}
                  alt=""
                  onError={(event) => {
                    event.currentTarget.onerror = null;
                    event.currentTarget.src = PRODUCT_IMAGE_FALLBACK;
                  }}
                  sx={{
                    width: '100%',
                    height: '100%',
                    objectFit: 'cover',
                    display: 'block',
                  }}
                />

                <Box
                  className={fontClassName.className}
                  sx={{
                    position: 'absolute',
                    top: 6,
                    left: 6,
                    px: 1,
                    py: 0.25,
                    borderRadius: '6px',
                    fontSize: 11,
                    fontWeight: 700,
                    bgcolor: isCover ? navy : 'rgba(255, 255, 255, 0.92)',
                    color: isCover ? '#fff' : '#17161D',
                    boxShadow: 1,
                  }}
                >
                  {isCover ? t('coverImage') : index + 1}
                </Box>

                <IconButton
                  size="small"
                  aria-label={t('delete')}
                  disabled={disabled || processing}
                  onClick={() => removePhoto(index)}
                  sx={{
                    ...tileButtonSx,
                    position: 'absolute',
                    top: 4,
                    right: 4,
                    color: red,
                  }}
                >
                  <Trash2 size={18} />
                </IconButton>

                <Box
                  sx={{
                    position: 'absolute',
                    left: 4,
                    right: 4,
                    bottom: 4,
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 0.5,
                  }}
                >
                  <IconButton
                    size="small"
                    aria-label={t('moveLeft')}
                    disabled={disabled || processing || isCover}
                    onClick={() => reorderPhoto(index, index - 1)}
                    sx={tileButtonSx}
                  >
                    <ChevronLeft size={18} />
                  </IconButton>
                  <IconButton
                    size="small"
                    aria-label={t('moveRight')}
                    disabled={
                      disabled || processing || index === photos.length - 1
                    }
                    onClick={() => reorderPhoto(index, index + 1)}
                    sx={tileButtonSx}
                  >
                    <ChevronRight size={18} />
                  </IconButton>
                </Box>
              </Box>
            );
          })}
        </Box>
      )}
    </Box>
  );
}
