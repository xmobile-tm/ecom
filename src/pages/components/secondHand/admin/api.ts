import BASE_URL from '@/lib/ApiEndpoints';
import { fileToken } from '@/lib/productImageOrder';
import type {
  SecondHandAdminItem,
  SecondHandInput,
} from '@/lib/secondHand/types';
import { reportHelperRefusal } from '@/pages/lib/helperRefusal';
import type { ResponseApi } from '@/pages/lib/types';

export type AdminStatusFilter = 'ALL' | 'ACTIVE' | 'EXPIRED' | 'SOLD';

export type StatusAction = 'sold' | 'activate' | 'renew';

export type AdminSecondHandListData = {
  items: SecondHandAdminItem[];
  total: number;
  pageCount: number;
};

export type ListingPhoto =
  | {
      key: string;
      kind: 'existing';
      basename: string;
      src: string;
    }
  | {
      key: string;
      kind: 'file';
      file: File;
      src: string;
    };

export const SECOND_HAND_ERR_KEYS = new Set<string>([
  'secondHandErrAccount',
  'secondHandErrSeller',
  'secondHandErrAgreed',
  'secondHandErrImei',
  'secondHandErrFields',
  'secondHandErrPhotos',
]);

export function resolveSecondHandErrorKey(message?: string): string {
  if (typeof message === 'string' && SECOND_HAND_ERR_KEYS.has(message)) {
    return message;
  }
  return 'secondHandSaveError';
}

function applyRefreshedToken(
  response: Response,
  setAccessToken?: (token: string) => void,
) {
  const nextToken = response.headers?.get('Authorization');
  if (nextToken && setAccessToken) {
    setAccessToken(nextToken.replace('Bearer ', ''));
  }
}

async function parseJsonResponse<T>(
  response: Response,
): Promise<ResponseApi<T>> {
  try {
    const parsed = (await response.json()) as ResponseApi<T>;
    const normalized = reportHelperRefusal(parsed);
    if (!response.ok && normalized.success !== false) {
      return { success: false, message: normalized.message };
    }
    return normalized;
  } catch {
    return { success: false };
  }
}

export function buildSecondHandFormData(
  input: SecondHandInput,
  photos: ListingPhoto[],
): FormData {
  const formData = new FormData();
  formData.append('data', JSON.stringify(input));

  const order: string[] = [];
  let fileIndex = 0;
  photos.forEach((photo) => {
    if (photo.kind === 'file') {
      order.push(fileToken(fileIndex));
      formData.append('images', photo.file);
      fileIndex += 1;
    } else {
      order.push(photo.basename);
    }
  });
  formData.append('order', JSON.stringify(order));
  return formData;
}

export async function fetchAdminSecondHandListings({
  status,
  page,
  accessToken,
  setAccessToken,
  signal,
}: {
  status: AdminStatusFilter;
  page: number;
  accessToken: string;
  setAccessToken?: (token: string) => void;
  signal?: AbortSignal;
}): Promise<ResponseApi<AdminSecondHandListData>> {
  const params = new URLSearchParams();
  if (status !== 'ALL') {
    params.set('status', status);
  }
  params.set('page', String(page));

  const response = await fetch(
    `${BASE_URL}/api/admin/second-hand?${params.toString()}`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      credentials: 'include',
      signal,
    },
  );
  applyRefreshedToken(response, setAccessToken);
  return parseJsonResponse<AdminSecondHandListData>(response);
}

export async function saveSecondHandListing({
  id,
  input,
  photos,
  accessToken,
  setAccessToken,
}: {
  id?: string;
  input: SecondHandInput;
  photos: ListingPhoto[];
  accessToken: string;
  setAccessToken?: (token: string) => void;
}): Promise<ResponseApi<SecondHandAdminItem>> {
  const formData = buildSecondHandFormData(input, photos);
  const path = id
    ? `/api/admin/second-hand/${encodeURIComponent(id)}`
    : '/api/admin/second-hand';

  const response = await fetch(`${BASE_URL}${path}`, {
    method: id ? 'PUT' : 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    body: formData,
    credentials: 'include',
  });
  applyRefreshedToken(response, setAccessToken);
  return parseJsonResponse<SecondHandAdminItem>(response);
}

export async function updateSecondHandStatus({
  id,
  action,
  accessToken,
  setAccessToken,
}: {
  id: string;
  action: StatusAction;
  accessToken: string;
  setAccessToken?: (token: string) => void;
}): Promise<ResponseApi<SecondHandAdminItem>> {
  const response = await fetch(
    `${BASE_URL}/api/admin/second-hand/${encodeURIComponent(id)}/status`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ action }),
      credentials: 'include',
    },
  );
  applyRefreshedToken(response, setAccessToken);
  return parseJsonResponse<SecondHandAdminItem>(response);
}

export async function deleteSecondHandListing({
  id,
  accessToken,
  setAccessToken,
}: {
  id: string;
  accessToken: string;
  setAccessToken?: (token: string) => void;
}): Promise<ResponseApi> {
  const response = await fetch(
    `${BASE_URL}/api/admin/second-hand/${encodeURIComponent(id)}`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
      credentials: 'include',
    },
  );
  applyRefreshedToken(response, setAccessToken);
  return parseJsonResponse(response);
}
