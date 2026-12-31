export const secondHandClasses = {
  list: {
    page: {
      web: 'w-full pt-7 pb-12',
      mobile: 'w-full px-4 pt-3 pb-8',
    },
    switchWrap: 'mb-4',
    header: {
      web: 'mb-5',
      mobile: 'mb-3',
    },
    title: {
      web: 'font-extrabold text-[30px] leading-[38px] tracking-[-0.02em] text-ink break-words',
      mobile:
        'font-bold text-[22px] leading-[28px] tracking-[-0.01em] text-ink break-words',
    },
    notice:
      'mb-5 flex items-start gap-2.5 rounded-2xl border border-[#F59E0B]/50 bg-[#FEF3C7] px-4 py-3 text-[13px] leading-snug text-[#92400E] break-words',
    noticeIcon: 'mt-0.5 h-5 w-5 shrink-0 text-[#B45309]',
    grid: {
      web: 'grid grid-cols-[repeat(auto-fill,minmax(min(230px,100%),1fr))] gap-4 w-full',
      mobile: 'grid grid-cols-2 gap-3 w-full',
    },
    empty:
      'flex w-full flex-col items-center justify-center rounded-2xl border border-hairline bg-fill/60 px-6 py-12 text-center',
    emptyIconWrap:
      'mb-3 flex h-14 w-14 items-center justify-center rounded-full bg-white text-muted border border-hairline',
    emptyTitle: 'text-[16px] font-bold text-ink break-words',
    clearLink:
      'mt-4 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-navy px-5 py-2.5 text-[14px] font-semibold text-white no-underline hover:bg-[#1A1258] transition-colors text-center break-words',
    pagination:
      'mt-8 flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-5',
    pageButton:
      'inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-hairline bg-white px-4 py-2 text-[14px] font-semibold text-ink no-underline hover:border-navy hover:text-navy transition-colors',
    pageButtonDisabled:
      'inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-hairline bg-fill px-4 py-2 text-[14px] font-semibold text-muted opacity-60 cursor-not-allowed',
    pageIndicator: 'text-[13px] font-medium text-muted',
  },
  filters: {
    wrap: {
      web: 'mb-6 flex flex-col gap-3 rounded-2xl border border-hairline bg-white p-3.5 sm:p-4',
      mobile:
        'mb-3.5 flex flex-col gap-2 rounded-2xl border border-hairline bg-white p-2.5',
    },
    chipRow: {
      web: 'flex flex-wrap gap-2',
      mobile:
        'flex flex-nowrap gap-2 overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
    },
    chipBase: {
      web: 'inline-flex min-h-[44px] items-center justify-center rounded-full border px-4 py-2 text-[13px] font-semibold leading-snug transition-colors cursor-pointer break-words text-center',
      mobile:
        'inline-flex shrink-0 whitespace-nowrap min-h-[44px] items-center justify-center rounded-full border px-3.5 py-2 text-[13px] font-semibold leading-snug transition-colors cursor-pointer',
    },
    chipIdle:
      'border-hairline bg-fill text-ink hover:border-navy/40 hover:bg-white',
    chipActive: 'border-navy bg-navy text-white',
    mobileBar: 'flex min-w-0 items-center gap-2',
    filterToggle:
      'inline-flex h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-hairline bg-fill px-3 text-[13px] font-semibold text-ink cursor-pointer hover:border-navy/40 transition-colors',
    filterToggleActive: 'border-navy bg-[#F3F2F8] text-navy',
    filterToggleIcon: 'h-4 w-4 shrink-0',
    filterBadge:
      'inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-navy px-1.5 text-[11px] font-bold leading-none text-white',
    mobileSort:
      'h-[44px] flex-1 min-w-0 rounded-xl border border-hairline bg-white px-2.5 text-[13px] font-medium text-ink focus:border-navy focus:outline-none',
    mobilePanel:
      'grid grid-cols-1 sm:grid-cols-2 gap-2.5 border-t border-hairline pt-2.5',
    controlsGrid: {
      web: 'grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3 items-end',
      mobile: 'grid grid-cols-1 sm:grid-cols-2 gap-3',
    },
    field: 'flex min-w-0 flex-col gap-1',
    label: 'text-[12px] font-semibold text-muted break-words',
    select:
      'min-h-[44px] w-full min-w-0 rounded-xl border border-hairline bg-white px-3 py-2 text-[14px] text-ink focus:border-navy focus:outline-none',
    priceGroup: 'grid grid-cols-2 gap-2 min-w-0 lg:col-span-2',
    priceInput:
      'min-h-[44px] w-full min-w-0 rounded-xl border border-hairline bg-white px-3 py-2 text-[14px] text-ink placeholder:text-muted focus:border-navy focus:outline-none',
    clearRow: 'flex justify-end',
    clearLink:
      'inline-flex min-h-[44px] items-center text-[13px] font-semibold text-navy no-underline hover:underline',
  },
  card: {
    link: 'block h-full min-w-0 text-inherit no-underline',
    box: {
      web: 'flex h-full w-full flex-col overflow-hidden rounded-2xl border border-[#F0EFF4] bg-white shadow-[0_6px_20px_rgba(20,16,60,0.05)] hover:shadow-[0_10px_28px_rgba(20,16,60,0.10)] transition-shadow duration-200',
      mobile:
        'flex h-full w-full flex-col overflow-hidden rounded-2xl border border-[#F0EFF4] bg-white shadow-[0_4px_14px_rgba(20,16,60,0.05)]',
    },
    imgBox: {
      web: 'relative flex aspect-[3/2] w-full items-center justify-center overflow-hidden bg-fill',
      mobile:
        'relative flex h-[128px] w-full items-center justify-center overflow-hidden bg-fill',
    },
    img: 'h-full w-full object-contain',
    body: {
      web: 'flex flex-1 min-w-0 flex-col gap-1.5 px-[14px] pt-3 pb-[14px]',
      mobile: 'flex flex-1 min-w-0 flex-col gap-1 px-2.5 pt-2.5 pb-3',
    },
    title: {
      web: 'text-[16px] font-semibold leading-[1.3] text-ink line-clamp-2 break-words',
      mobile:
        'text-[13px] font-semibold leading-[1.3] text-ink line-clamp-2 break-words',
    },
    meta: {
      web: 'text-[12px] leading-snug text-muted break-words',
      mobile: 'text-[11px] leading-snug text-muted break-words',
    },
    condition: {
      web: 'text-[12px] font-medium leading-snug text-[#4A4959] break-words',
      mobile: 'text-[11px] font-medium leading-snug text-[#4A4959] break-words',
    },
    price: {
      web: 'mt-auto pt-1 font-bold text-[22px] leading-none text-navy break-words',
      mobile:
        'mt-auto pt-1 font-bold text-[15px] leading-none text-navy break-words',
    },
    priceUnit: {
      web: 'ml-1 text-[13px] font-normal text-muted',
      mobile: 'ml-1 text-[10px] font-normal text-muted',
    },
    sellerBadgeBase:
      'mt-1.5 inline-flex max-w-full flex-wrap items-center gap-x-1 gap-y-0.5 self-start rounded-lg px-2 py-1 text-[11px] font-semibold leading-tight break-words',
    sellerXmobile: 'bg-navy text-white',
    sellerPrivate: 'border border-[#F59E0B]/40 bg-[#FEF3C7] text-[#92400E]',
  },
  detail: {
    page: {
      web: 'w-full pt-5 pb-12',
      mobile: 'w-full px-4 pt-3 pb-10',
    },
    backLink:
      'mb-4 inline-flex min-h-[44px] items-center gap-2 rounded-xl px-2 text-[14px] font-semibold text-navy no-underline hover:bg-fill transition-colors break-words',
    backIcon: 'h-4 w-4 shrink-0',
    mainGrid: {
      web: 'grid w-full gap-8 grid-cols-[minmax(0,1fr)_340px] xl:grid-cols-[minmax(0,500px)_minmax(0,1fr)_340px] items-start',
      mobile: 'flex w-full flex-col gap-5',
    },
    galleryCol: {
      web: 'col-start-1 row-start-1 flex min-w-0 flex-col',
      mobile: 'flex w-full min-w-0 flex-col',
    },
    infoCol: {
      web: 'col-start-1 row-start-2 xl:col-start-2 xl:row-start-1 flex min-w-0 flex-col gap-5',
      mobile: 'flex w-full min-w-0 flex-col gap-5',
    },
    sellerCol: {
      web: 'col-start-2 row-start-1 row-end-3 xl:col-start-3 xl:row-end-2 min-w-0',
      mobile: 'w-full min-w-0',
    },
    title: {
      web: 'text-[28px] font-extrabold leading-[1.18] tracking-[-0.02em] text-ink break-words',
      mobile:
        'text-[22px] font-bold leading-[1.22] tracking-[-0.01em] text-ink break-words',
    },
    priceRow: 'flex flex-wrap items-baseline gap-1.5',
    price: {
      web: 'text-[30px] font-extrabold leading-none tracking-[-0.02em] text-navy',
      mobile: 'text-[26px] font-bold leading-none text-navy',
    },
    priceSold: 'text-muted line-through',
    priceUnit: 'text-[14px] font-semibold text-muted',
    conditionCard: 'rounded-2xl border border-hairline bg-fill px-4 py-3',
    conditionLabel: 'text-[12px] font-semibold text-muted break-words',
    conditionValue: 'mt-0.5 text-[15px] font-bold text-ink break-words',
    conditionHint: 'mt-0.5 text-[13px] leading-snug text-[#4A4959] break-words',
    section:
      'flex min-w-0 flex-col gap-2.5 border-t border-hairline pt-4 first:border-t-0 first:pt-0',
    sectionTitle: 'text-[15px] font-bold text-ink break-words',
    detailsList: 'flex flex-col divide-y divide-[#F4F3F7]',
    detailRow:
      'grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] items-start gap-3 py-2.5',
    detailKey: 'text-[13px] leading-snug text-muted break-words',
    detailVal:
      'text-right text-[13px] font-semibold leading-snug text-ink break-words',
    chipList: 'flex flex-wrap gap-2',
    defectChip:
      'rounded-xl border border-[#F59E0B]/40 bg-[#FEF3C7]/70 px-3 py-1.5 text-[13px] font-medium leading-snug text-[#92400E] break-words',
    includedChip:
      'rounded-xl border border-hairline bg-fill px-3 py-1.5 text-[13px] font-medium leading-snug text-ink break-words',
    noDefects:
      'text-[14px] leading-snug text-[#1F8A5B] font-medium break-words',
    noteText:
      'whitespace-pre-wrap break-words rounded-2xl border border-hairline bg-fill/70 px-4 py-3 text-[14px] leading-relaxed text-ink',
    postedDate: 'text-[13px] text-muted break-words',
  },
  sellerBox: {
    card: 'flex min-w-0 flex-col gap-4 rounded-[18px] border border-hairline bg-white p-5 shadow-[0_10px_28px_rgba(20,16,60,0.06)]',
    badgeBase:
      'inline-flex max-w-full items-center gap-1.5 self-start rounded-full px-3 py-1 text-[12px] font-bold leading-snug break-words',
    badgeXmobile: 'bg-navy text-white',
    badgePrivate: 'border border-[#F59E0B]/50 bg-[#FEF3C7] text-[#92400E]',
    badgeSold: 'bg-fill text-muted border border-hairline',
    sellerMeta: 'flex flex-col gap-1.5',
    metaRow:
      'flex items-center gap-2 text-[14px] font-semibold text-ink break-words min-w-0',
    metaSubRow:
      'flex items-center gap-2 text-[13px] text-muted break-words min-w-0',
    metaIcon: 'h-4 w-4 shrink-0 text-muted',
    warningBox:
      'flex items-start gap-2.5 rounded-2xl border border-[#F59E0B] bg-[#FEF3C7] p-3.5 text-[#92400E]',
    warningIcon: 'mt-0.5 h-5 w-5 shrink-0 text-[#B45309]',
    warningContent: 'flex min-w-0 flex-col gap-1',
    warningTitle: 'text-[14px] font-bold leading-snug break-words',
    warningBody: 'text-[13px] leading-snug break-words',
    warrantyRow:
      'flex items-center gap-2 rounded-xl bg-[#F3F2F8] px-3.5 py-2.5 text-[13px] font-semibold text-navy break-words',
    warrantyIcon: 'h-4 w-4 shrink-0 text-navy',
    actions: 'flex flex-col gap-2.5',
    callButton:
      'flex min-h-[48px] w-full flex-col items-center justify-center rounded-xl bg-navy px-4 py-2.5 text-center text-white no-underline hover:bg-[#1A1258] transition-colors',
    callButtonRow:
      'flex flex-wrap items-center justify-center gap-2 text-[14px] font-bold leading-snug break-words',
    callPhone: 'mt-0.5 text-[13px] font-medium text-white/90 break-all',
    chatButton:
      'flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-navy bg-white px-4 py-2.5 text-[14px] font-semibold text-navy hover:bg-[#F3F2F8] transition-colors cursor-pointer break-words text-center',
    reportButton:
      'flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-hairline bg-white px-4 py-2.5 text-[13px] font-semibold text-muted hover:border-[#B45309]/40 hover:text-[#92400E] transition-colors cursor-pointer break-words text-center',
    actionIcon: 'h-4 w-4 shrink-0',
    soldTitle: 'text-[18px] font-bold text-ink break-words',
    soldText: 'text-[14px] leading-snug text-muted break-words',
  },
};
