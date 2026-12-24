import { PAGE_SIZE_OPTIONS } from '@/pages/components/admin/useTablePagination';
import {
  Box,
  FormControl,
  MenuItem,
  Pagination,
  Select,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useTranslations } from 'next-intl';

interface TablePaginationBarProps {
  page: number;
  pageCount: number;
  pageSize: number;
  totalRows: number;
  onPageChange: (page: number) => void;
  onPageSizeChange: (pageSize: number) => void;
}

/** Rows-per-page picker, the shown range and the page buttons under a table. */
export default function TablePaginationBar({
  page,
  pageCount,
  pageSize,
  totalRows,
  onPageChange,
  onPageSizeChange,
}: TablePaginationBarProps) {
  const theme = useTheme();
  const isMdUp = useMediaQuery(theme.breakpoints.up('md'));
  const t = useTranslations();

  return (
    <Box className="flex flex-row flex-wrap items-center justify-between gap-2">
      <Box className="flex flex-row items-center gap-2">
        <Typography color="text.secondary" fontSize={14}>
          {t('paginationRowsPerPage')}
        </Typography>
        <FormControl size="small">
          <Select
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            inputProps={{ 'aria-label': t('paginationRowsPerPage') }}
          >
            {PAGE_SIZE_OPTIONS.map((size) => (
              <MenuItem key={size} value={size}>
                {size}
              </MenuItem>
            ))}
          </Select>
        </FormControl>
        <Typography color="text.secondary" fontSize={14}>
          {t('paginationRange', {
            from: (page - 1) * pageSize + 1,
            to: Math.min(page * pageSize, totalRows),
            total: totalRows,
          })}
        </Typography>
      </Box>
      <Pagination
        count={pageCount}
        page={page}
        onChange={(_event, value) => onPageChange(value)}
        color="primary"
        showFirstButton
        showLastButton
        siblingCount={isMdUp ? 1 : 0}
        size={isMdUp ? 'medium' : 'small'}
      />
    </Box>
  );
}
