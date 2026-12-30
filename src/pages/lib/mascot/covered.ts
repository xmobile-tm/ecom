/**
 * An open dialog, sheet, menu or picture viewer. All of them are MUI modals,
 * which are put straight into the body when they open and taken out when they
 * have closed. (One with `keepMounted` would stay, so don't use that.)
 */
const MODAL = 'body > .MuiModal-root';
/** Anything else that covers the page while it exists, marked by hand. */
const COVER = '[data-mascot-cover]';

const TEXT_FIELD =
  'textarea, select, [contenteditable="true"], input:not([type="checkbox"], [type="radio"], [type="button"], [type="submit"], [type="range"], [type="file"])';

/** A keyboard takes at least this part of the screen. */
const KEYBOARD_SHARE = 0.25;

function keyboardUp() {
  // On a computer nothing comes up when a field is focused.
  const touch = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  if (touch && document.activeElement?.matches(TEXT_FIELD)) return true;
  const view = window.visualViewport;
  if (!view) return false;
  return view.height * view.scale < window.innerHeight * (1 - KEYBOARD_SHARE);
}

/**
 * Tells when Max has to make way for a while, and when he may come back: a
 * dialog is open or the keyboard is up. Calls back at once with how it is now.
 * Returns the function that stops it.
 */
export function watchCovered(tell: (covered: boolean) => void) {
  let last: boolean | null = null;
  const check = () => {
    const covered =
      document.querySelector(`${MODAL}, ${COVER}`) != null || keyboardUp();
    if (covered === last) return;
    last = covered;
    tell(covered);
  };
  const covers = new MutationObserver(check);
  covers.observe(document.body, { childList: true, subtree: true });
  // While a field loses focus to another one, `activeElement` is the body.
  let timer: number | undefined;
  const checkSoon = () => {
    window.clearTimeout(timer);
    timer = window.setTimeout(check, 100);
  };
  document.addEventListener('focusin', check);
  document.addEventListener('focusout', checkSoon);
  window.visualViewport?.addEventListener('resize', check);
  check();
  return () => {
    window.clearTimeout(timer);
    covers.disconnect();
    document.removeEventListener('focusin', check);
    document.removeEventListener('focusout', checkSoon);
    window.visualViewport?.removeEventListener('resize', check);
  };
}
