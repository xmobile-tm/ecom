import {
  REJECT_PRESETS,
  REJECT_REASON_MAX,
  type RejectPreset,
} from '@/lib/suggestions/apiTypes';
import {
  Box,
  Button,
  type ButtonProps,
  Chip,
  Drawer,
  Stack,
  TextField,
  Typography,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import { type ReactNode, useEffect, useId, useState } from 'react';

type BottomPanelProps = {
  open: boolean;
  title: string;
  confirmLabel: string;
  confirmColor?: ButtonProps['color'];
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  children?: ReactNode;
};

/** A panel from the bottom with Cancel and one main button. */
function BottomPanel({
  open,
  title,
  confirmLabel,
  confirmColor = 'primary',
  busy = false,
  onCancel,
  onConfirm,
  children,
}: BottomPanelProps) {
  const t = useTranslations();
  const titleId = useId();

  return (
    <Drawer
      anchor="bottom"
      open={open}
      // An action is running: the panel stays until it answers.
      onClose={busy ? undefined : onCancel}
      sx={{ zIndex: (theme) => theme.zIndex.modal }}
      PaperProps={{
        role: 'dialog',
        'aria-modal': true,
        'aria-labelledby': titleId,
        sx: {
          maxWidth: 600,
          maxHeight: '90dvh',
          mx: 'auto',
          borderTopLeftRadius: 16,
          borderTopRightRadius: 16,
          overflowY: 'auto',
        },
      }}
    >
      <Stack
        spacing={2}
        sx={{
          p: 2,
          pb: 'calc(16px + env(safe-area-inset-bottom))',
          overflowWrap: 'anywhere',
        }}
      >
        <Typography id={titleId} variant="h6" component="h2">
          {title}
        </Typography>
        {children}
        <Box sx={{ display: 'flex', gap: 1 }}>
          <Button
            variant="outlined"
            color="inherit"
            disabled={busy}
            onClick={onCancel}
            sx={{ minHeight: 44, flex: '1 1 0' }}
          >
            {t('approvalCancel')}
          </Button>
          <Button
            variant="contained"
            color={confirmColor}
            disabled={busy}
            onClick={onConfirm}
            sx={{ minHeight: 44, flex: '1 1 0' }}
          >
            {confirmLabel}
          </Button>
        </Box>
      </Stack>
    </Drawer>
  );
}

export type RejectWhy = { preset?: RejectPreset; reason?: string };

export type RejectPanelProps = {
  open: boolean;
  /** How many changes are being rejected. */
  count: number;
  busy?: boolean;
  onCancel: () => void;
  /** Typed text is sent instead of a chosen reason; both may be absent. */
  onSubmit: (why: RejectWhy) => void;
};

/** Asks why, without requiring an answer. */
export function RejectPanel({
  open,
  count,
  busy,
  onCancel,
  onSubmit,
}: RejectPanelProps) {
  const t = useTranslations();
  const [preset, setPreset] = useState<RejectPreset>();
  const [text, setText] = useState('');

  useEffect(() => {
    if (!open) return;
    setPreset(undefined);
    setText('');
  }, [open]);

  const submit = () => {
    const reason = text.trim();
    if (reason) onSubmit({ reason });
    else onSubmit(preset ? { preset } : {});
  };

  return (
    <BottomPanel
      open={open}
      title={t('approvalRejectTitle', { count })}
      confirmLabel={t('approvalSendReject')}
      confirmColor="error"
      busy={busy}
      onCancel={onCancel}
      onConfirm={submit}
    >
      <Typography variant="body2" color="text.secondary">
        {t('approvalReasonOptional')}
      </Typography>
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
        {(Object.keys(REJECT_PRESETS) as RejectPreset[]).map((key) => (
          <Chip
            key={key}
            label={t(REJECT_PRESETS[key])}
            color={preset === key ? 'primary' : 'default'}
            variant={preset === key ? 'filled' : 'outlined'}
            aria-pressed={preset === key}
            disabled={busy}
            onClick={() => setPreset(preset === key ? undefined : key)}
            sx={{ height: 44, borderRadius: 22 }}
          />
        ))}
      </Box>
      <TextField
        label={t('approvalReasonOther')}
        value={text}
        onChange={(event) => setText(event.target.value)}
        disabled={busy}
        multiline
        minRows={2}
        fullWidth
        inputProps={{ maxLength: REJECT_REASON_MAX }}
      />
    </BottomPanel>
  );
}

export type ConfirmPanelProps = BottomPanelProps;

/** "Are you sure?", with whatever says what will happen as `children`. */
export function ConfirmPanel(props: ConfirmPanelProps) {
  return <BottomPanel {...props} />;
}
