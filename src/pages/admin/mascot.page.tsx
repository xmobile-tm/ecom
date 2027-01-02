import { canViewAdminPanel, isStaffGrade } from '@/lib/roles';
import AdminLayout, {
  TOPBAR_HEIGHT,
} from '@/pages/components/admin/AdminLayout';
import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import {
  completeSettings,
  completeSwitch,
  MASTER_SWITCHES,
  SETTING_PAIRS,
  SETTING_ROWS,
  STARTING_SETTINGS,
  type MascotSettings,
  type MasterSwitch,
  type SettingKey,
  type SettingRow,
} from '@/pages/lib/mascot/settings';
import { mascotSettingsSchema } from '@/pages/lib/mascot/settingsSchema';
import type { MascotConfig } from '@/pages/lib/mascot/useMascotSettings';
import { useUserContext } from '@/pages/lib/UserContext';
import { colors, fontClassName } from '@/styles/theme';
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Divider,
  FormControlLabel,
  Radio,
  RadioGroup,
  Snackbar,
  TextField,
  Typography,
} from '@mui/material';
import { GetServerSideProps } from 'next';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { useEffect, useState } from 'react';

interface Props {
  /** Null when the saved settings couldn't be loaded. */
  initialConfig: MascotConfig | null;
}

/** What is typed in the fields, which isn't always a number. */
type Typed = Record<SettingKey, string>;

const GROUPS = Array.from(new Set(SETTING_ROWS.map((row) => row.group)));

const fieldId = (key: SettingKey) => `mascot-${key}`;

const toTyped = (settings: Readonly<MascotSettings>) =>
  Object.fromEntries(
    SETTING_ROWS.map(({ key }) => [key, String(settings[key])]),
  ) as Typed;

// Number('') is 0, which would save an emptied field as a real value. Russian
// phone keyboards offer a comma instead of a point.
const toNumber = (value: string) =>
  value.trim() === '' ? NaN : Number(value.replace(',', '.'));

const toSettings = (typed: Typed) =>
  Object.fromEntries(
    SETTING_ROWS.map(({ key }) => [key, toNumber(typed[key])]),
  ) as MascotSettings;

export const getServerSideProps: GetServerSideProps = async (ctx) => {
  // The shared guard redirects whoever may not see the admin panel.
  const guarded = await adminServerSideProps()(ctx);
  if (!('props' in guarded)) return guarded;
  const { props: guardedProps } = guarded as { props: object };

  let initialConfig: MascotConfig | null = null;
  try {
    const { default: dbClient } = await import('@/lib/dbClient');
    const saved = await dbClient.mascotConfig.findUnique({ where: { id: 1 } });
    initialConfig = {
      master: completeSwitch(saved?.master),
      settings: completeSettings(saved?.settings),
    };
  } catch (error) {
    console.error('Failed to load mascot settings:', error);
  }
  return { props: { ...guardedProps, initialConfig } };
};

function MascotForm({ initialConfig }: { initialConfig: MascotConfig }) {
  const t = useTranslations();
  const { user, accessToken } = useUserContext();
  // A Helper only looks.
  const canEdit = isStaffGrade(user?.grade);
  const fetchWithCreds = useFetchWithCreds();
  const [master, setMaster] = useState(initialConfig.master);
  const [typed, setTyped] = useState(() => toTyped(initialConfig.settings));
  // Mistakes are shown from the first refused save on, then follow the typing.
  const [showErrors, setShowErrors] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{
    text: string;
    severity: 'success' | 'info' | 'error';
  } | null>(null);
  const [noticeOpen, setNoticeOpen] = useState(false);

  const tell = (text: string, severity: 'success' | 'info' | 'error') => {
    setNotice({ text, severity });
    setNoticeOpen(true);
  };

  /** What is wrong, per field. Empty when it can be saved. */
  const findErrors = (settings: MascotSettings) => {
    const errors: Partial<Record<SettingKey, string>> = {};
    const checked = mascotSettingsSchema.safeParse(settings);
    if (checked.success) return errors;

    SETTING_ROWS.forEach(({ key, min, max }) => {
      if (!(settings[key] >= min && settings[key] <= max)) {
        errors[key] = t('mascotInvalidRange', {
          name: t(`mascotValue_${key}`),
          min,
          max,
        });
      }
    });
    // Shown at both fields: either may be the one that was changed.
    SETTING_PAIRS.forEach(([low, high]) => {
      if (settings[low] > settings[high]) {
        const text = t('mascotInvalidPair', {
          low: t(`mascotValue_${low}`),
          high: t(`mascotValue_${high}`),
        });
        errors[low] ??= text;
        errors[high] ??= text;
      }
    });
    return errors;
  };

  const errors = showErrors ? findErrors(toSettings(typed)) : {};

  const handleSave = async () => {
    const settings = toSettings(typed);
    const found = findErrors(settings);
    const firstWrong = SETTING_ROWS.find(({ key }) => found[key]);
    if (firstWrong) {
      setShowErrors(true);
      // The page is long, so bring the mistake into view.
      document.getElementById(fieldId(firstWrong.key))?.focus();
      return;
    }

    setShowErrors(false);
    setSaving(true);
    try {
      const response = await fetchWithCreds({
        accessToken: accessToken ?? '',
        path: '/api/mascot-config',
        method: 'PUT',
        body: { master, settings },
      });
      if (response.success) tell(t('mascotSaveSuccess'), 'success');
      else tell(t('mascotSaveError'), 'error');
    } catch (error) {
      console.error('Failed to save mascot settings:', error);
      tell(t('mascotSaveError'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    setTyped(toTyped(STARTING_SETTINGS));
    setShowErrors(false);
    tell(t('mascotResetDone'), 'info');
  };

  const valueRow = ({
    key,
    unit,
    min,
    max,
  }: SettingRow & { key: SettingKey }) => (
    <Box
      key={key}
      className="flex flex-col gap-2 py-4 md:flex-row md:gap-8"
      sx={{ borderTop: '1px solid', borderColor: 'divider' }}
    >
      <Box className="md:flex-1">
        <Typography
          component="label"
          htmlFor={fieldId(key)}
          fontWeight={600}
          fontSize={15}
          className={fontClassName.className}
        >
          {t(`mascotValue_${key}`)}
        </Typography>
        <Typography
          fontSize={13}
          color="text.secondary"
          className={fontClassName.className}
        >
          {t(`mascotHelp_${key}`)}
        </Typography>
      </Box>
      <Box className="md:w-[340px]">
        <Box className="flex items-center gap-3">
          <TextField
            id={fieldId(key)}
            value={typed[key]}
            onChange={(e) => {
              const { value } = e.target;
              setTyped((now) => ({ ...now, [key]: value }));
            }}
            error={Boolean(errors[key])}
            size="small"
            disabled={!canEdit}
            autoComplete="off"
            inputProps={{
              inputMode: 'decimal',
              'aria-describedby': `${fieldId(key)}-note`,
            }}
            sx={{ width: 110, flexShrink: 0 }}
          />
          <Typography fontSize={14} className={fontClassName.className}>
            {t(`mascotUnit_${unit}`)}
          </Typography>
        </Box>
        <Typography
          id={`${fieldId(key)}-note`}
          fontSize={12}
          color={errors[key] ? 'error' : 'text.secondary'}
          className={fontClassName.className}
          sx={{ mt: 0.5 }}
        >
          {errors[key] ?? t('mascotRange', { min, max })}
        </Typography>
      </Box>
    </Box>
  );

  return (
    <Box className="flex flex-col gap-6 w-full max-w-[860px]">
      <Typography
        fontSize={14}
        color="text.secondary"
        className={fontClassName.className}
      >
        {t('mascotConfigDesc')}
      </Typography>
      <Divider />

      <Box>
        <Typography
          id="mascot-master"
          component="h2"
          fontWeight={700}
          fontSize={18}
          className={fontClassName.className}
        >
          {t('mascotMaster')}
        </Typography>
        <Typography
          fontSize={13}
          color="text.secondary"
          className={fontClassName.className}
        >
          {t('mascotMasterDesc')}
        </Typography>
        <RadioGroup
          row
          aria-labelledby="mascot-master"
          value={master}
          onChange={(e) => setMaster(e.target.value as MasterSwitch)}
        >
          {MASTER_SWITCHES.map((value) => (
            <FormControlLabel
              key={value}
              value={value}
              disabled={!canEdit}
              control={<Radio />}
              label={t(`mascotMaster_${value}`)}
            />
          ))}
        </RadioGroup>
      </Box>

      {GROUPS.map((group) => (
        <Box key={group} component="section">
          <Typography
            component="h2"
            fontWeight={700}
            fontSize={18}
            className={fontClassName.className}
            sx={{ mb: 1 }}
          >
            {t(`mascotGroup_${group}`)}
          </Typography>
          {SETTING_ROWS.filter((row) => row.group === group).map(valueRow)}
        </Box>
      ))}

      {canEdit && (
        <Box className="flex flex-wrap gap-3">
          <Button
            variant="contained"
            onClick={handleSave}
            disabled={saving}
            sx={{
              textTransform: 'none',
              minWidth: 120,
              minHeight: 44,
              backgroundColor: colors.main,
              '&:hover': { backgroundColor: colors.buttonHoverBg },
            }}
            startIcon={
              saving ? <CircularProgress size={16} color="inherit" /> : null
            }
          >
            {saving ? t('loading') : t('save')}
          </Button>
          <Button
            variant="outlined"
            onClick={handleReset}
            disabled={saving}
            sx={{ textTransform: 'none', minHeight: 44 }}
          >
            {t('mascotReset')}
          </Button>
        </Box>
      )}

      <Snackbar
        open={noticeOpen}
        autoHideDuration={4000}
        // At the bottom it would cover the Save button on a phone.
        anchorOrigin={{ vertical: 'top', horizontal: 'center' }}
        sx={{ top: { xs: TOPBAR_HEIGHT + 8, sm: TOPBAR_HEIGHT + 8 } }}
        onClose={(_, reason) => {
          if (reason !== 'clickaway') setNoticeOpen(false);
        }}
      >
        <Alert
          onClose={() => setNoticeOpen(false)}
          severity={notice?.severity}
          variant="filled"
          sx={{ width: '100%' }}
        >
          {notice?.text}
        </Alert>
      </Snackbar>
    </Box>
  );
}

export default function MascotConfigPage({ initialConfig }: Props) {
  const router = useRouter();
  const t = useTranslations();
  const { user, isLoading } = useUserContext();
  const isAuthorized = canViewAdminPanel(user?.grade);

  // The server already blocks everyone else; this covers a session that ends
  // while the page is open.
  useEffect(() => {
    if (!isLoading && !isAuthorized) router.replace('/');
  }, [isLoading, isAuthorized, router]);

  if (isLoading || !isAuthorized) return null;

  return (
    <AdminLayout titleKey="mascotConfig">
      {initialConfig ? (
        <MascotForm initialConfig={initialConfig} />
      ) : (
        // No form: saving it would overwrite the real settings.
        <Alert
          severity="error"
          action={
            <Button
              color="inherit"
              size="small"
              onClick={() => router.replace(router.asPath)}
            >
              {t('tryAgain')}
            </Button>
          }
        >
          {t('mascotLoadError')}
        </Alert>
      )}
    </AdminLayout>
  );
}
