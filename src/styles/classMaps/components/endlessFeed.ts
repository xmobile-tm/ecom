import { homePageClasses } from '@/styles/classMaps';

/** The endless "You might also like" feed (issue #533). */
export const endlessFeedClasses = {
  root: 'w-full flex flex-col mt-6',
  // "That's all that matched": the line where the asked-for list ends.
  endOfResults: 'flex items-center gap-3 w-full mb-5',
  endOfResultsLine: 'flex-1 h-px bg-[#E4E3EA]',
  endOfResultsText: {
    web: 'shrink-0 text-[14px] font-medium leading-tight text-muted text-center max-w-[70%]',
    mobile:
      'shrink-0 text-[12px] font-medium leading-tight text-muted text-center max-w-[70%]',
  },
  // Same as home's section heads.
  head: {
    web: homePageClasses.web.sectionHead,
    mobile: 'flex items-center justify-between gap-3 mb-3',
  },
  title: {
    web: homePageClasses.web.sectionTitle,
    mobile:
      'min-w-0 font-bold text-[16px] leading-tight tracking-[-0.01em] text-[#17161D]',
  },
  // The gap is the grid's own, so the chunks read as one grid.
  chunks: {
    web: 'flex flex-col gap-4 w-full',
    mobile: 'flex flex-col gap-3 w-full',
  },
  grid: {
    web: homePageClasses.web.productGrid,
    mobile: 'grid grid-cols-2 gap-3 w-full',
  },
  status: 'w-full flex flex-col items-center text-center py-6 gap-3',
  statusText: 'text-[14px] font-medium text-muted',
  endCard:
    'w-full flex flex-col items-center text-center gap-3 mt-6 mb-4 py-6 px-4 rounded-[20px] bg-fill',
  endTitle: 'text-[15px] font-semibold text-[#17161D]',
  button: 'h-10 px-5 rounded-full bg-navy text-white text-[14px] font-semibold',
};
