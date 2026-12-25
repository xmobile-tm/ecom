export const layoutClasses = {
  main: {
    web: 'h-full w-full px-[2vw]',
    mobile: 'h-full w-full',
    // The sticky home search must stay within a parent that grows with the
    // page; h-full would limit its sticky range to the viewport.
    mobileHome: 'min-h-screen w-full',
  },
  mobileBackButton:
    'absolute top-2 left-4 right-4 z-10 flex items-center gap-2.5',
  mobilePageTitle:
    'min-w-0 flex-1 truncate text-[20px] leading-6 font-bold tracking-[-0.01em] text-[#17161D]',
};
