import localFont from 'next/font/local';

// Design-system tokens (navy/red/ink), see xmobile-app-redesign/project/XMobile.dc.html
export const navy = '#20166E';
export const red = '#E41E2B';
export const ink = '#17161D';
export const muted = '#8B8A98';
export const hairline = '#ECECF1';
export const fill = '#F5F5F8';
export const pageBg = '#E9E8EE';
/** Chat presence indicator. Shared by the widget, the /chat page and the session list. */
export const onlineGreen = '#1F9A5A';
/** Outgoing chat bubble fill. */
export const chatBubbleOut = '#E3E0F7';
/** Chat message list wallpaper base background. */
export const chatWallpaperBg = '#ECEAF2';
/** Chat timestamp and metadata text with >= 4.5:1 contrast on white and chatBubbleOut. */
export const chatMeta = '#5F5E70';
/** Chat composer bar background fill. */
export const chatComposerBar = '#F0EFF4';
/** Chat failed-message error indicator color. */
export const chatError = '#B3261E';

export const colors = {
  text: {
    web: ink,
    mobile: navy,
  },
  blackText: ink,
  main: navy,
  mainWebMobile: {
    web: navy,
    mobile: ink,
  },
  paperBackground: {
    web: fill,
    mobile: '#fff',
  },
  border: {
    web: '#fff',
    mobile: hairline,
  },
  borderHover: {
    web: navy,
    mobile: navy,
  },
  placeholder: muted,
  buttonHoverBg: '#1A1258',
  lightRed: '#FDECEE',
  darkBlue: navy,
  white: '#fff',
  black: '#000',
};

// Onest 2.001, self-hosted so builds don't download it from Google Fonts (a Google
// hiccup once failed a deploy). One variable file holds every weight and every
// character we need (Latin, Turkmen/Turkish letters, Cyrillic). License: fonts/Onest-OFL.txt.
// Source: github.com/google/fonts ofl/onest/Onest[wght].ttf, converted to woff2.
export const fontClassName = localFont({
  src: './fonts/Onest-Variable.woff2',
  weight: '100 900',
  style: 'normal',
  display: 'swap',
});

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
};

export const radius = {
  input: 12,
  card: 16,
  pill: 999,
};

export const units = {
  inputHeight: {
    web: '60px',
    mobile: '48px',
  },
  inputFontSize: {
    web: '18px',
    mobile: '14px',
  },
  breadcrumbs: {
    web: 10,
    mobile: 4,
  },
  mt: {
    web: 64,
    mobile: 0,
  },
};

export const img = {
  not_found: {
    web: '/icons/404.png',
    mobile: '/icons/404-mobile.png',
  },
};
