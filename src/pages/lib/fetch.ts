import BASE_URL from '@/lib/ApiEndpoints';
import { reportHelperRefusal } from '@/pages/lib/helperRefusal';
import { ResponseApi } from '@/pages/lib/types';
import { useUserContext } from '@/pages/lib/UserContext';
import { useCallback } from 'react';

export const fetchWithoutCreds = async <K>(
  path: string,
  method: string,
  body?: object,
): Promise<ResponseApi<K>> => {
  const data = await (
    await fetch(`${BASE_URL}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
      },
      body: method === 'GET' ? null : JSON.stringify(body),
      credentials: 'include',
    })
  ).json();
  return reportHelperRefusal(data);
};

export function useFetchWithCreds() {
  const { setAccessToken } = useUserContext();
  return useCallback(
    async <K>({
      accessToken,
      path,
      method,
      body,
    }: {
      accessToken: string;
      path: string;
      method: string;
      body?: object;
    }): Promise<ResponseApi<K>> => {
      const response = await fetch(`${BASE_URL}${path}`, {
        method,
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${accessToken}`,
        },
        body: method === 'GET' ? null : JSON.stringify(body),
        credentials: 'include',
      });
      const newAccessToken = response.headers.get('Authorization');
      if (newAccessToken) {
        setAccessToken(newAccessToken.replace('Bearer ', ''));
      }
      const data = await response.json();
      return reportHelperRefusal(data);
    },
    [setAccessToken],
  );
}

/**
 * A file only a signed-in user may see (an `<img src>` cannot send the token).
 * Throws when the answer is not a success.
 */
export function useFetchBlobWithCreds() {
  const { setAccessToken } = useUserContext();
  return useCallback(
    async ({
      accessToken,
      path,
    }: {
      accessToken: string;
      path: string;
    }): Promise<Blob> => {
      const response = await fetch(`${BASE_URL}${path}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        credentials: 'include',
      });
      const newAccessToken = response.headers.get('Authorization');
      if (newAccessToken) {
        setAccessToken(newAccessToken.replace('Bearer ', ''));
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.blob();
    },
    [setAccessToken],
  );
}
