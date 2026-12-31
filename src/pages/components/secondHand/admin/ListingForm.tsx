import {
  conditionHintKey,
  conditionKey,
  DEFECTS,
  defectKey,
  DETAIL_FIELDS,
  deviceKey,
  fieldKey,
  INCLUDED,
  includedKey,
  MAX_IMAGES,
  optionKey,
  parseSecondHandInput,
  REPAIRED,
  repairedKey,
  SECOND_HAND_CONDITIONS,
  SECOND_HAND_DEVICES,
  SECOND_HAND_SELLERS,
  WATER_DAMAGE,
  waterKey,
  type DetailField,
  type Device,
  type Seller,
} from '@/lib/secondHand/fields';
import type { SecondHandAdminItem } from '@/lib/secondHand/types';
import UnsavedEditsDialog from '@/pages/components/admin/UnsavedEditsDialog';
import {
  getProductMediaUrl,
  PRODUCT_IMAGE_FALLBACK,
} from '@/pages/lib/mediaUrls';
import type { BrandProps } from '@/pages/lib/types';
import { hideTextfieldSpinButtons } from '@/pages/lib/utils';
import { useUserContext } from '@/pages/lib/UserContext';
import { fontClassName, hairline, ink, muted, navy, red } from '@/styles/theme';
import {
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControl,
  FormControlLabel,
  FormLabel,
  IconButton,
  InputAdornment,
  InputLabel,
  MenuItem,
  Radio,
  RadioGroup,
  Select,
  TextField,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import {
  resolveSecondHandErrorKey,
  saveSecondHandListing,
  type ListingPhoto,
} from './api';
import PhotosEditor from './PhotosEditor';

type DetailValue = string | boolean;

type FormState = {
  seller: Seller | '';
  device: Device;
  brandId: string;
  model: string;
  color: string;
  priceTmt: string;
  condition: string;
  details: Record<string, DetailValue>;
  repaired: string;
  waterDamage: string;
  defects: string[];
  included: string[];
  note: string;
  imei: string;
  warrantyDays: string;
  sellerName: string;
  sellerPhone: string;
  sellerCity: string;
  sellerAgreed: boolean;
  accountRemoved: boolean;
};

const IMEI_DEVICES = new Set<Device>(['PHONE', 'TABLET']);

function detailsFromListing(
  listing: SecondHandAdminItem,
): Record<string, DetailValue> {
  const result: Record<string, DetailValue> = {};
  const fields = DETAIL_FIELDS[listing.device];
  fields.forEach((field) => {
    const raw = listing.details[field.key];
    if (field.kind === 'bool') {
      result[field.key] = Boolean(raw);
    } else if (field.kind === 'int') {
      result[field.key] = typeof raw === 'number' ? String(raw) : '';
    } else {
      result[field.key] = typeof raw === 'string' ? raw : '';
    }
  });
  return result;
}

function initialFormState(listing?: SecondHandAdminItem): FormState {
  if (!listing) {
    return {
      seller: '',
      device: 'PHONE',
      brandId: '',
      model: '',
      color: '',
      priceTmt: '',
      condition: '',
      details: {},
      repaired: '',
      waterDamage: '',
      defects: [],
      included: [],
      note: '',
      imei: '',
      warrantyDays: '',
      sellerName: '',
      sellerPhone: '',
      sellerCity: '',
      sellerAgreed: false,
      accountRemoved: false,
    };
  }
  return {
    seller: listing.seller,
    device: listing.device,
    brandId: listing.brandId ?? '',
    model: listing.model,
    color: listing.color ?? '',
    priceTmt: String(listing.priceTmt),
    condition: listing.condition,
    details: detailsFromListing(listing),
    repaired: listing.repaired,
    waterDamage: listing.waterDamage,
    defects: [...listing.defects],
    included: [...listing.included],
    note: listing.note ?? '',
    imei: listing.imei ?? '',
    warrantyDays:
      listing.warrantyDays != null ? String(listing.warrantyDays) : '',
    sellerName: listing.sellerName ?? '',
    sellerPhone: listing.sellerPhone ?? '',
    sellerCity: listing.sellerCity ?? '',
    sellerAgreed: listing.sellerAgreed,
    accountRemoved: listing.accountRemoved,
  };
}

function initialPhotos(listing?: SecondHandAdminItem): ListingPhoto[] {
  if (!listing) return [];
  return listing.imgUrls.map((basename, index) => ({
    key: `existing-${index}-${basename}`,
    kind: 'existing',
    basename,
    src: getProductMediaUrl('bad', basename) ?? PRODUCT_IMAGE_FALLBACK,
  }));
}

function activeDetailsForSnapshot(
  device: Device,
  details: Record<string, DetailValue>,
): Record<string, DetailValue> {
  const result: Record<string, DetailValue> = {};
  DETAIL_FIELDS[device].forEach((field) => {
    const val = details[field.key];
    if (field.kind === 'bool') {
      result[field.key] = Boolean(val);
    } else {
      result[field.key] = typeof val === 'string' ? val : '';
    }
  });
  return result;
}

function snapshotState(form: FormState, photos: ListingPhoto[]): string {
  const isXmobile = form.seller === 'XMOBILE';
  const isPrivate = form.seller === 'PRIVATE';
  const hasImei = IMEI_DEVICES.has(form.device);
  return JSON.stringify({
    seller: form.seller,
    device: form.device,
    brandId: form.brandId,
    model: form.model,
    color: form.color,
    priceTmt: form.priceTmt,
    condition: form.condition,
    details: activeDetailsForSnapshot(form.device, form.details),
    repaired: form.repaired,
    waterDamage: form.waterDamage,
    defects: [...form.defects].sort(),
    included: [...form.included].sort(),
    note: form.note,
    imei: hasImei ? form.imei : '',
    warrantyDays: isXmobile ? form.warrantyDays : '',
    sellerName: isPrivate ? form.sellerName : '',
    sellerPhone: isPrivate ? form.sellerPhone : '',
    sellerCity: isPrivate ? form.sellerCity : '',
    sellerAgreed: isPrivate ? form.sellerAgreed : false,
    accountRemoved: form.accountRemoved,
    photos: photos.map((photo) =>
      photo.kind === 'existing' ? `e:${photo.basename}` : `f:${photo.key}`,
    ),
  });
}

function buildRawInput(form: FormState): Record<string, unknown> {
  const details: Record<string, unknown> = {};
  DETAIL_FIELDS[form.device].forEach((field) => {
    const val = form.details[field.key];
    if (field.kind === 'bool') {
      details[field.key] = Boolean(val);
      return;
    }
    const str = typeof val === 'string' ? val.trim() : '';
    if (str === '') return;
    if (field.kind === 'int') {
      details[field.key] = Number(str);
      return;
    }
    details[field.key] = str;
  });

  const isXmobile = form.seller === 'XMOBILE';
  const isPrivate = form.seller === 'PRIVATE';
  const hasImei = IMEI_DEVICES.has(form.device);
  const priceStr = form.priceTmt.trim();
  const warrantyStr = form.warrantyDays.trim();

  return {
    device: form.device,
    brandId: form.brandId || null,
    model: form.model,
    color: form.color || null,
    priceTmt: priceStr === '' ? undefined : Number(priceStr),
    condition: form.condition,
    repaired: form.repaired,
    waterDamage: form.waterDamage,
    defects: form.defects,
    included: form.included,
    note: form.note || null,
    details,
    warrantyDays: isXmobile && warrantyStr !== '' ? Number(warrantyStr) : null,
    accountRemoved: form.accountRemoved,
    imei: hasImei ? form.imei || null : null,
    seller: form.seller,
    sellerName: isPrivate ? form.sellerName || null : null,
    sellerPhone: isPrivate ? form.sellerPhone || null : null,
    sellerCity: isPrivate ? form.sellerCity || null : null,
    sellerAgreed: isPrivate ? form.sellerAgreed : false,
  };
}

function toggleInList(list: string[], value: string): string[] {
  return list.includes(value)
    ? list.filter((item) => item !== value)
    : [...list, value];
}

export default function ListingForm({
  listing,
  brands,
  onClose,
  onSaved,
}: {
  listing?: SecondHandAdminItem;
  brands: BrandProps[];
  onClose: () => void;
  onSaved: (saved: SecondHandAdminItem) => void;
}) {
  const t = useTranslations();
  const theme = useTheme();
  const isMdUp = useMediaQuery(theme.breakpoints.up('md'));
  const { accessToken, setAccessToken } = useUserContext();

  const [form, setForm] = useState<FormState>(() => initialFormState(listing));
  const [photos, setPhotos] = useState<ListingPhoto[]>(() =>
    initialPhotos(listing),
  );
  const [initialSnapshot] = useState(() =>
    snapshotState(initialFormState(listing), initialPhotos(listing)),
  );
  const [saving, setSaving] = useState(false);
  const [processingPhotos, setProcessingPhotos] = useState(false);
  const [errorKey, setErrorKey] = useState<string | null>(null);
  const [confirmCloseOpen, setConfirmCloseOpen] = useState(false);

  const isDirty = snapshotState(form, photos) !== initialSnapshot;
  const sortedBrands = useMemo(
    () => [...brands].sort((a, b) => a.name.localeCompare(b.name)),
    [brands],
  );
  const knownBrandIds = useMemo(
    () => new Set(brands.map((brand) => brand.id)),
    [brands],
  );

  const deviceFields = DETAIL_FIELDS[form.device];
  const showImei = IMEI_DEVICES.has(form.device);
  const isXmobile = form.seller === 'XMOBILE';
  const isPrivate = form.seller === 'PRIVATE';

  const handleDeviceChange = (nextDevice: Device) => {
    setForm((prev) => ({
      ...prev,
      device: nextDevice,
    }));
  };

  const setDetailValue = (key: string, value: DetailValue) => {
    setForm((prev) => ({
      ...prev,
      details: { ...prev.details, [key]: value },
    }));
  };

  const requestClose = () => {
    if (saving) return;
    if (isDirty) {
      setConfirmCloseOpen(true);
    } else {
      onClose();
    }
  };

  const handleSave = async (): Promise<boolean> => {
    if (saving || processingPhotos) return false;
    const raw = buildRawInput(form);
    const parsed = parseSecondHandInput(raw);
    if (parsed.ok === false) {
      setErrorKey(parsed.message);
      return false;
    }
    if (photos.length < 1 || photos.length > MAX_IMAGES) {
      setErrorKey('secondHandErrPhotos');
      return false;
    }

    setErrorKey(null);
    setSaving(true);
    try {
      const res = await saveSecondHandListing({
        id: listing?.id,
        input: parsed.data,
        photos,
        accessToken,
        setAccessToken,
      });
      if (res.success && res.data) {
        onSaved(res.data);
        return true;
      }
      setErrorKey(resolveSecondHandErrorKey(res.message));
      return false;
    } catch {
      setErrorKey('secondHandSaveError');
      return false;
    } finally {
      setSaving(false);
    }
  };

  const renderDetailField = (field: DetailField) => {
    const label = t(fieldKey(field.key));
    const current = form.details[field.key];

    if (field.kind === 'int') {
      return (
        <TextField
          key={`${form.device}-${field.key}`}
          fullWidth
          size="small"
          type="number"
          required={Boolean(field.required)}
          label={label}
          value={typeof current === 'string' ? current : ''}
          onChange={(event) => setDetailValue(field.key, event.target.value)}
          InputProps={{
            ...hideTextfieldSpinButtons,
            inputProps: {
              ...hideTextfieldSpinButtons.inputProps,
              min: field.min,
              max: field.max,
              step: 1,
              inputMode: 'numeric',
            },
            endAdornment: field.unit ? (
              <InputAdornment position="end">{field.unit}</InputAdornment>
            ) : undefined,
          }}
        />
      );
    }

    if (field.kind === 'choice') {
      const labelId = `detail-label-${form.device}-${field.key}`;
      const selectId = `detail-select-${form.device}-${field.key}`;
      return (
        <FormControl
          key={`${form.device}-${field.key}`}
          fullWidth
          size="small"
          required={Boolean(field.required)}
        >
          <InputLabel id={labelId}>{label}</InputLabel>
          <Select
            labelId={labelId}
            id={selectId}
            label={label}
            value={typeof current === 'string' ? current : ''}
            onChange={(event) => setDetailValue(field.key, event.target.value)}
          >
            {!field.required && <MenuItem value="">—</MenuItem>}
            {field.options.map((opt) => (
              <MenuItem key={opt} value={opt}>
                {t(optionKey(field.key, opt))}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
      );
    }

    return (
      <FormControlLabel
        key={`${form.device}-${field.key}`}
        sx={{ minHeight: 44, m: 0 }}
        control={
          <Checkbox
            checked={Boolean(current)}
            onChange={(event) =>
              setDetailValue(field.key, event.target.checked)
            }
          />
        }
        label={label}
      />
    );
  };

  return (
    <>
      <Dialog
        open
        fullScreen={!isMdUp}
        fullWidth
        maxWidth="md"
        onClose={requestClose}
        PaperProps={{
          className: fontClassName.className,
          sx: { borderRadius: isMdUp ? '16px' : 0 },
        }}
      >
        <DialogTitle
          sx={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            borderBottom: `1px solid ${hairline}`,
            py: 1.5,
            px: { xs: 2, md: 3 },
          }}
        >
          <Typography
            component="span"
            className={fontClassName.className}
            sx={{ fontSize: 18, fontWeight: 700, color: ink }}
          >
            {listing ? t('secondHandEdit') : t('secondHandAdd')}
          </Typography>
          <IconButton
            aria-label={t('close')}
            disabled={saving}
            onClick={requestClose}
            sx={{ width: 44, height: 44 }}
          >
            <X size={20} />
          </IconButton>
        </DialogTitle>

        <DialogContent
          sx={{
            display: 'flex',
            flexDirection: 'column',
            gap: 2.5,
            py: 2.5,
            px: { xs: 2, md: 3 },
          }}
        >
          {/* 1. Who is selling */}
          <FormControl required>
            <FormLabel>{t('secondHandWhoSells')}</FormLabel>
            <RadioGroup
              row
              value={form.seller}
              onChange={(event) =>
                setForm((prev) => ({
                  ...prev,
                  seller: event.target.value as Seller,
                }))
              }
              sx={{ gap: 1, mt: 0.5 }}
            >
              {SECOND_HAND_SELLERS.map((sellerOption) => (
                <FormControlLabel
                  key={sellerOption}
                  value={sellerOption}
                  control={<Radio />}
                  label={
                    sellerOption === 'XMOBILE'
                      ? t('secondHandSoldByXmobile')
                      : t('secondHandPrivateSeller')
                  }
                  sx={{
                    minHeight: 44,
                    m: 0,
                    pr: 1.5,
                    borderRadius: '10px',
                    border: `1px solid ${form.seller === sellerOption ? navy : hairline}`,
                  }}
                />
              ))}
            </RadioGroup>
          </FormControl>

          {/* 2. Device */}
          <FormControl required>
            <FormLabel>{t('secondHandDevice')}</FormLabel>
            <RadioGroup
              row
              value={form.device}
              onChange={(event) =>
                handleDeviceChange(event.target.value as Device)
              }
              sx={{ gap: 1, mt: 0.5 }}
            >
              {SECOND_HAND_DEVICES.map((deviceOption) => (
                <FormControlLabel
                  key={deviceOption}
                  value={deviceOption}
                  control={<Radio />}
                  label={t(deviceKey(deviceOption))}
                  sx={{
                    minHeight: 44,
                    m: 0,
                    pr: 1.5,
                    borderRadius: '10px',
                    border: `1px solid ${form.device === deviceOption ? navy : hairline}`,
                  }}
                />
              ))}
            </RadioGroup>
          </FormControl>

          {/* 3. Brand (optional) */}
          <FormControl fullWidth size="small">
            <InputLabel id="second-hand-brand-label">{t('brand')}</InputLabel>
            <Select
              labelId="second-hand-brand-label"
              id="second-hand-brand-select"
              label={t('brand')}
              value={knownBrandIds.has(form.brandId) ? form.brandId : ''}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, brandId: event.target.value }))
              }
            >
              <MenuItem value="">{t('noBrand')}</MenuItem>
              {sortedBrands.map((brand) => (
                <MenuItem key={brand.id} value={brand.id}>
                  {brand.name}
                </MenuItem>
              ))}
            </Select>
          </FormControl>

          {/* 4. Model, 5. Color, 6. Price */}
          <Box
            sx={{
              display: 'grid',
              gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' },
              gap: 2,
            }}
          >
            <TextField
              fullWidth
              size="small"
              required
              label={t('secondHandModel')}
              value={form.model}
              inputProps={{ maxLength: 120 }}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, model: event.target.value }))
              }
            />
            <TextField
              fullWidth
              size="small"
              label={t('color')}
              value={form.color}
              inputProps={{ maxLength: 60 }}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, color: event.target.value }))
              }
            />
          </Box>

          <TextField
            fullWidth
            size="small"
            required
            type="number"
            label={t('secondHandPrice')}
            value={form.priceTmt}
            onChange={(event) =>
              setForm((prev) => ({ ...prev, priceTmt: event.target.value }))
            }
            InputProps={{
              ...hideTextfieldSpinButtons,
              inputProps: {
                ...hideTextfieldSpinButtons.inputProps,
                min: 1,
                max: 1_000_000,
                step: 1,
                inputMode: 'numeric',
              },
              endAdornment: (
                <InputAdornment position="end">{t('manat')}</InputAdornment>
              ),
            }}
          />

          {/* 7. Condition with its hint */}
          <FormControl required>
            <FormLabel>{t('secondHandCondition')}</FormLabel>
            <RadioGroup
              value={form.condition}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, condition: event.target.value }))
              }
              sx={{ display: 'flex', flexDirection: 'column', gap: 1, mt: 0.5 }}
            >
              {SECOND_HAND_CONDITIONS.map((conditionOption) => (
                <FormControlLabel
                  key={conditionOption}
                  value={conditionOption}
                  control={<Radio />}
                  sx={{
                    minHeight: 48,
                    m: 0,
                    py: 0.5,
                    pr: 1.5,
                    borderRadius: '10px',
                    border: `1px solid ${
                      form.condition === conditionOption ? navy : hairline
                    }`,
                    alignItems: 'center',
                  }}
                  label={
                    <Box>
                      <Typography
                        className={fontClassName.className}
                        sx={{ fontSize: 14, fontWeight: 600, color: ink }}
                      >
                        {t(conditionKey(conditionOption))}
                      </Typography>
                      <Typography
                        className={fontClassName.className}
                        sx={{ fontSize: 12, color: muted }}
                      >
                        {t(conditionHintKey(conditionOption))}
                      </Typography>
                    </Box>
                  }
                />
              ))}
            </RadioGroup>
          </FormControl>

          <Divider />

          {/* 8. Device's own fields */}
          <Box className="flex flex-col gap-2">
            <Typography
              className={fontClassName.className}
              sx={{ fontSize: 14, fontWeight: 700, color: ink }}
            >
              {t('secondHandDetails')}
            </Typography>
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' },
                gap: 2,
              }}
            >
              {deviceFields.map(renderDetailField)}
            </Box>
          </Box>

          <Divider />

          {/* 9. Repairs */}
          <FormControl required>
            <FormLabel>{t('secondHandRepaired')}</FormLabel>
            <RadioGroup
              row
              value={form.repaired}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, repaired: event.target.value }))
              }
              sx={{ gap: 1, mt: 0.5 }}
            >
              {REPAIRED.map((option) => (
                <FormControlLabel
                  key={option}
                  value={option}
                  control={<Radio />}
                  label={t(repairedKey(option))}
                  sx={{ minHeight: 44, m: 0, pr: 1.5 }}
                />
              ))}
            </RadioGroup>
          </FormControl>

          {/* 10. Water damage */}
          <FormControl required>
            <FormLabel>{t('secondHandWaterDamage')}</FormLabel>
            <RadioGroup
              row
              value={form.waterDamage}
              onChange={(event) =>
                setForm((prev) => ({
                  ...prev,
                  waterDamage: event.target.value,
                }))
              }
              sx={{ gap: 1, mt: 0.5 }}
            >
              {WATER_DAMAGE.map((option) => (
                <FormControlLabel
                  key={option}
                  value={option}
                  control={<Radio />}
                  label={t(waterKey(option))}
                  sx={{ minHeight: 44, m: 0, pr: 1.5 }}
                />
              ))}
            </RadioGroup>
          </FormControl>

          {/* 11. Defects */}
          <FormControl>
            <FormLabel>{t('secondHandDefects')}</FormLabel>
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' },
                mt: 0.5,
              }}
            >
              {DEFECTS.map((defect) => (
                <FormControlLabel
                  key={defect}
                  sx={{ minHeight: 44, m: 0 }}
                  control={
                    <Checkbox
                      checked={form.defects.includes(defect)}
                      onChange={() =>
                        setForm((prev) => ({
                          ...prev,
                          defects: toggleInList(prev.defects, defect),
                        }))
                      }
                    />
                  }
                  label={t(defectKey(defect))}
                />
              ))}
            </Box>
          </FormControl>

          {/* 12. Included */}
          <FormControl>
            <FormLabel>{t('secondHandIncluded')}</FormLabel>
            <Box
              sx={{
                display: 'grid',
                gridTemplateColumns: { xs: '1fr 1fr', sm: 'repeat(3, 1fr)' },
                mt: 0.5,
              }}
            >
              {INCLUDED.map((inc) => (
                <FormControlLabel
                  key={inc}
                  sx={{ minHeight: 44, m: 0 }}
                  control={
                    <Checkbox
                      checked={form.included.includes(inc)}
                      onChange={() =>
                        setForm((prev) => ({
                          ...prev,
                          included: toggleInList(prev.included, inc),
                        }))
                      }
                    />
                  }
                  label={t(includedKey(inc))}
                />
              ))}
            </Box>
          </FormControl>

          {/* 13. Note */}
          <TextField
            fullWidth
            multiline
            minRows={2}
            size="small"
            label={t('secondHandNote')}
            value={form.note}
            inputProps={{ maxLength: 1000 }}
            onChange={(event) =>
              setForm((prev) => ({ ...prev, note: event.target.value }))
            }
          />

          {/* 14. IMEI (PHONE and TABLET only) */}
          {showImei && (
            <TextField
              fullWidth
              size="small"
              label={t('secondHandImei')}
              value={form.imei}
              inputProps={{ inputMode: 'numeric' }}
              onChange={(event) =>
                setForm((prev) => ({ ...prev, imei: event.target.value }))
              }
            />
          )}

          {/* 15. Warranty days (XMOBILE only) */}
          {isXmobile && (
            <TextField
              fullWidth
              size="small"
              type="number"
              label={t('secondHandWarrantyDays')}
              value={form.warrantyDays}
              onChange={(event) =>
                setForm((prev) => ({
                  ...prev,
                  warrantyDays: event.target.value,
                }))
              }
              InputProps={{
                ...hideTextfieldSpinButtons,
                inputProps: {
                  ...hideTextfieldSpinButtons.inputProps,
                  min: 1,
                  max: 730,
                  step: 1,
                  inputMode: 'numeric',
                },
              }}
            />
          )}

          {/* 16. Seller fields (PRIVATE only) */}
          {isPrivate && (
            <Box className="flex flex-col gap-3">
              <Box
                sx={{
                  display: 'grid',
                  gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr 1fr' },
                  gap: 2,
                }}
              >
                <TextField
                  fullWidth
                  size="small"
                  required
                  label={t('secondHandSellerName')}
                  value={form.sellerName}
                  inputProps={{ maxLength: 80 }}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      sellerName: event.target.value,
                    }))
                  }
                />
                <TextField
                  fullWidth
                  size="small"
                  required
                  type="tel"
                  label={t('secondHandSellerPhone')}
                  value={form.sellerPhone}
                  inputProps={{ inputMode: 'tel' }}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      sellerPhone: event.target.value,
                    }))
                  }
                />
                <TextField
                  fullWidth
                  size="small"
                  required
                  label={t('secondHandSellerCity')}
                  value={form.sellerCity}
                  inputProps={{ maxLength: 80 }}
                  onChange={(event) =>
                    setForm((prev) => ({
                      ...prev,
                      sellerCity: event.target.value,
                    }))
                  }
                />
              </Box>
              <FormControlLabel
                sx={{ minHeight: 44, m: 0 }}
                control={
                  <Checkbox
                    checked={form.sellerAgreed}
                    onChange={(event) =>
                      setForm((prev) => ({
                        ...prev,
                        sellerAgreed: event.target.checked,
                      }))
                    }
                  />
                }
                label={t('secondHandAgreed')}
              />
            </Box>
          )}

          {/* 17. Account removed */}
          <FormControlLabel
            sx={{ minHeight: 44, m: 0 }}
            control={
              <Checkbox
                checked={form.accountRemoved}
                onChange={(event) =>
                  setForm((prev) => ({
                    ...prev,
                    accountRemoved: event.target.checked,
                  }))
                }
              />
            }
            label={t('secondHandAccountRemoved')}
          />

          <Divider />

          {/* 18. Photos */}
          <PhotosEditor
            photos={photos}
            onChange={setPhotos}
            disabled={saving}
            onProcessingChange={setProcessingPhotos}
          />
        </DialogContent>

        <DialogActions
          sx={{
            borderTop: `1px solid ${hairline}`,
            px: { xs: 2, md: 3 },
            py: 1.5,
            gap: 1.5,
            flexWrap: 'wrap',
            justifyContent: 'space-between',
          }}
        >
          <Box sx={{ flex: '1 1 200px', minWidth: 0 }}>
            {errorKey && (
              <Typography
                role="alert"
                className={fontClassName.className}
                sx={{ fontSize: 13, fontWeight: 600, color: red }}
              >
                {t(errorKey)}
              </Typography>
            )}
          </Box>
          <Box className="flex flex-row items-center gap-2">
            <Button
              variant="outlined"
              disabled={saving}
              onClick={requestClose}
              className={fontClassName.className}
              sx={{
                textTransform: 'none',
                minHeight: 44,
                borderRadius: '10px',
                borderColor: hairline,
                color: ink,
              }}
            >
              {t('cancel')}
            </Button>
            <Button
              variant="contained"
              disabled={saving || processingPhotos}
              onClick={() => {
                handleSave();
              }}
              className={fontClassName.className}
              sx={{
                textTransform: 'none',
                minHeight: 44,
                minWidth: 112,
                borderRadius: '10px',
                bgcolor: navy,
                '&:hover': { bgcolor: '#1A1258' },
              }}
            >
              {t('save')}
            </Button>
          </Box>
        </DialogActions>
      </Dialog>

      {confirmCloseOpen && (
        <UnsavedEditsDialog
          text={t('confirmClose')}
          isSaving={saving || processingPhotos}
          onCancel={() => setConfirmCloseOpen(false)}
          onDiscard={() => {
            setConfirmCloseOpen(false);
            onClose();
          }}
          onSave={() => {
            setConfirmCloseOpen(false);
            handleSave();
          }}
        />
      )}
    </>
  );
}
