import { LOCALE_COOKIE_NAME } from '@/pages/lib/constants';
import { languages } from '@/pages/lib/languages';
import { switchLocale } from '@/pages/lib/switchLocale';
import { setCookie } from '@/pages/lib/utils';
import { fontClassName } from '@/styles/theme';
import { Box, MenuItem, Select, Typography } from '@mui/material';
import { Globe } from 'lucide-react';
import { useRouter } from 'next/router';

/**
 * Language picker for the admin top bar. Same list, cookie and switch logic as
 * the shop header; switching keeps the admin page and its query string.
 */
export default function AdminLanguageSelect() {
  const router = useRouter();
  const current = router.locale ?? router.defaultLocale ?? 'ru';

  return (
    <Select
      value={current}
      variant="standard"
      disableUnderline
      sx={{
        display: 'flex',
        alignItems: 'center',
        '& .MuiSelect-select': {
          display: 'flex',
          alignItems: 'center',
          py: 0,
          minHeight: 0,
          height: 'auto',
          lineHeight: 1,
        },
      }}
      inputProps={{ 'aria-label': 'language' }}
      renderValue={(value) => (
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.75 }}>
          <Globe size={16} />
          <Typography
            className={fontClassName.className}
            sx={{ fontSize: 13, display: { xs: 'none', sm: 'block' } }}
          >
            {languages.find((lang) => lang.val === value)?.name}
          </Typography>
        </Box>
      )}
      onChange={(event) => {
        const newLocale = event.target.value;
        setCookie(LOCALE_COOKIE_NAME, newLocale);
        switchLocale(router, newLocale);
      }}
    >
      {languages.map((lang) => (
        <MenuItem key={lang.val} value={lang.val}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
            <Box
              component="img"
              src={lang.img}
              alt=""
              sx={{ width: 24, height: 18 }}
            />
            <Typography className={fontClassName.className}>
              {lang.name}
            </Typography>
          </Box>
        </MenuItem>
      ))}
    </Select>
  );
}
