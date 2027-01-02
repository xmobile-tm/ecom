import { isStaffGrade } from '@/lib/roles';
import AdminLayout from '@/pages/components/admin/AdminLayout';
import { adminServerSideProps } from '@/pages/components/admin/adminServerSideProps';
import { useFetchWithCreds } from '@/pages/lib/fetch';
import { usePlatform } from '@/pages/lib/PlatformContext';
import { useUserContext } from '@/pages/lib/UserContext';
import { fontClassName } from '@/styles/theme';
import {
  Alert,
  Box,
  CircularProgress,
  MenuItem,
  Paper,
  Select,
  Snackbar,
  Typography,
} from '@mui/material';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/router';
import { useEffect, useState } from 'react';

// Server logs can hold secrets, so SUPERUSER only.
export const getServerSideProps = adminServerSideProps(true);

interface LogFile {
  filename: string;
  content: string;
}

export default function LogsPage() {
  const t = useTranslations();

  // The API answers in English only, so its known errors are translated here.
  // Unknown ones are shown as they came.
  const contentError = (message = '') => {
    if (message.includes('not found')) return t('serverLogsNotFound');
    const size = message.match(/too large \(([\d.]+)MB\)/)?.[1];
    return size
      ? t('serverLogsTooLarge', { size })
      : message || t('serverLogsContentFailed');
  };

  const router = useRouter();
  const { user, accessToken, isLoading } = useUserContext();
  const fetchWithCreds = useFetchWithCreds();
  const platform = usePlatform();

  const [logFiles, setLogFiles] = useState<string[]>([]);
  const [selectedLogFile, setSelectedLogFile] = useState<string>('');
  const [logContent, setLogContent] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [loadingFiles, setLoadingFiles] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [snackbarOpen, setSnackbarOpen] = useState(false);
  const [snackbarMessage, setSnackbarMessage] = useState<string>('');

  // Redirect to sign in if not authenticated
  useEffect(() => {
    if (!isLoading && !user) {
      router.push('/user/signin');
    }
  }, [user, isLoading, router]);

  // Check admin permissions
  useEffect(() => {
    if (!user) return;

    if (!isStaffGrade(user.grade)) {
      router.push('/');
    }
  }, [user, router]);

  // Fetch list of log files
  useEffect(() => {
    if (!accessToken || !user || !isStaffGrade(user.grade)) {
      return;
    }

    const fetchLogFiles = async () => {
      setLoadingFiles(true);
      setError(null);
      try {
        const response = await fetchWithCreds<string[]>({
          accessToken: accessToken!,
          path: '/api/server-logs',
          method: 'GET',
        });

        if (response.success && response.data) {
          setLogFiles(response.data);
          if (response.data.length > 0 && !selectedLogFile) {
            setSelectedLogFile(response.data[0]);
          }
        } else {
          const errorMessage = response.message || t('serverLogsFilesFailed');
          setError(errorMessage);
          setSnackbarMessage(errorMessage);
          setSnackbarOpen(true);
        }
      } catch (err) {
        const errorMessage =
          err instanceof Error ? err.message : t('serverLogsFilesFailed');
        setError(errorMessage);
        setSnackbarMessage(errorMessage);
        setSnackbarOpen(true);
      } finally {
        setLoadingFiles(false);
      }
    };

    fetchLogFiles();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken, user]);

  // Fetch log content when a file is selected
  useEffect(() => {
    if (!selectedLogFile || !accessToken) return;

    const fetchLogContent = async () => {
      setLoading(true);
      setError(null);
      setLogContent('');
      try {
        const response = await fetchWithCreds<LogFile>({
          accessToken: accessToken!,
          path: `/api/server-logs/${selectedLogFile}`,
          method: 'GET',
        });

        if (response.success && response.data) {
          setLogContent(response.data.content);
        } else {
          const errorMessage = contentError(response.message);
          setError(errorMessage);
          setSnackbarMessage(errorMessage);
          setSnackbarOpen(true);
          setLogContent('');
        }
      } catch (err) {
        const errorMessage =
          err instanceof Error ? err.message : t('serverLogsContentFailed');
        setError(errorMessage);
        setSnackbarMessage(errorMessage);
        setSnackbarOpen(true);
        setLogContent('');
      } finally {
        setLoading(false);
      }
    };

    fetchLogContent();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLogFile, accessToken]);

  if (isLoading) {
    return null;
  }

  if (!user || !isStaffGrade(user.grade)) {
    return null;
  }

  return (
    <AdminLayout titleKey="serverLogs">
      <Box className="flex flex-col gap-4 w-full h-full">
        {/* Log File Selector */}
        <Box className="flex flex-col gap-2">
          <Typography
            className={fontClassName.className}
            variant="body2"
            fontWeight={500}
          >
            {t('serverLogsSelectFile')}
          </Typography>
          {loadingFiles ? (
            <Box className="flex items-center justify-center py-4">
              <CircularProgress size={24} />
            </Box>
          ) : (
            <Select
              value={selectedLogFile}
              onChange={(e) => setSelectedLogFile(e.target.value)}
              displayEmpty
              fullWidth
              sx={{
                backgroundColor: 'white',
                borderRadius: '10px',
              }}
            >
              {logFiles.length === 0 ? (
                <MenuItem value="" disabled>
                  {t('serverLogsNoFiles')}
                </MenuItem>
              ) : (
                logFiles.map((file) => (
                  <MenuItem key={file} value={file}>
                    {file}
                  </MenuItem>
                ))
              )}
            </Select>
          )}
        </Box>

        {/* Log Content Display */}
        {selectedLogFile && (
          <Box className="flex flex-col gap-2 flex-1 min-h-0">
            <Typography
              className={fontClassName.className}
              variant="body2"
              fontWeight={500}
            >
              {selectedLogFile}
            </Typography>
            {loading && (
              <Box className="flex items-center justify-center py-12">
                <CircularProgress />
              </Box>
            )}
            {!loading && error && (
              <Alert severity="error" className="w-full">
                {error}
              </Alert>
            )}
            {!loading && !error && (
              <Paper
                elevation={0}
                sx={{
                  flex: 1,
                  minHeight: 0,
                  backgroundColor: '#1e1e1e',
                  color: '#d4d4d4',
                  p: 2,
                  overflow: 'auto',
                  fontFamily: 'monospace',
                  fontSize: platform === 'web' ? '14px' : '12px',
                  lineHeight: 1.5,
                }}
              >
                <Box
                  component="pre"
                  sx={{
                    margin: 0,
                    whiteSpace: 'pre-wrap',
                    wordBreak: 'break-word',
                  }}
                >
                  {logContent || t('serverLogsNoContent')}
                </Box>
              </Paper>
            )}
          </Box>
        )}

        {/* Snackbar for errors */}
        <Snackbar
          open={snackbarOpen}
          autoHideDuration={6000}
          onClose={(_, reason) => {
            if (reason === 'clickaway') {
              return;
            }
            setSnackbarOpen(false);
          }}
        >
          <Alert
            onClose={() => setSnackbarOpen(false)}
            severity="error"
            variant="filled"
            sx={{ width: '100%' }}
          >
            {snackbarMessage}
          </Alert>
        </Snackbar>
      </Box>
    </AdminLayout>
  );
}
