export const layoutClasses = {
  main: {
    web: 'h-full w-full px-[2vw]',
    mobile: 'h-full w-full',
    // The sticky home search must stay within a parent that grows with the
    // page; h-full would limit its sticky range to the viewport.
    mobileHome: 'min-h-screen w-full',
  },
  // Sits in the top margin admin pages already leave on mobile (at least
  // mobileAppBarHeight), so pages don't need to make room for it.
  mobileBackButton: 'absolute top-2 left-4 z-10',
};
