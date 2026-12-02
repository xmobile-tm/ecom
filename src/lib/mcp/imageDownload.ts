/**
 * Fetches an image ChatGPT handed to a tool (`openai/fileParams` gives a
 * short-lived `download_url`). The server makes this request, so it is
 * locked down against being pointed anywhere else (SSRF): https only, one
 * family of hosts, no redirects, a size cap and a timeout.
 */
import { urlHost } from './config';

/**
 * ChatGPT's file links are on its Azure storage accounts, e.g.
 * `oaisdmntprseasia.blob.core.windows.net`. A storage account anyone
 * registers with this prefix would pass too; that only lets them hand over an
 * image, which anyone can already do by pasting one into the chat, and
 * nothing internal is reachable through it.
 */
const ALLOWED_HOST = /^oaisdmntpr[a-z0-9]{1,14}\.blob\.core\.windows\.net$/;

/**
 * Some ChatGPT accounts (seen for European ones) get links on OpenAI's own
 * regional hosts, e.g. `sdmntprnortheu.oaiusercontent.com`. They are tried,
 * but the VM couldn't connect to them from Turkmenistan when this was
 * written, so a failed connection tells the caller to use the admin panel.
 * `oaiusercontent.com` is OpenAI's own domain, so nobody else can add hosts
 * under it.
 */
const REGIONAL_CHATGPT_HOST = /^sdmntpr[a-z0-9]{1,20}\.oaiusercontent\.com$/;

/**
 * Other developers report ChatGPT file links on `chatgpt.com` itself. Like the
 * regional hosts it is OpenAI's own, and gets the same admin panel fallback.
 */
const CHATGPT_HOST = /^chatgpt\.com$/;

export const MAX_IMAGE_DOWNLOAD_BYTES = 10 * 1024 * 1024;
/** Covers the whole transfer, body included. The VM's link is slow. */
const DOWNLOAD_TIMEOUT_MS = 60_000;

export class ImageDownloadError extends Error {
  constructor(
    message: string,
    /** Set when the URL itself was refused, as opposed to a failed transfer. */
    public readonly refusedHost: string | null = null,
    /** Set when one of OpenAI's own hosts couldn't be reached from the VM. */
    public readonly unreachableHost: string | null = null,
  ) {
    super(message);
  }
}

/** https, default port, no credentials, and a hostname matching `host`. */
function isStrictHttpsUrl(raw: string, host: RegExp): boolean {
  try {
    const url = new URL(raw);
    return (
      url.protocol === 'https:' &&
      url.username === '' &&
      url.password === '' &&
      url.port === '' &&
      host.test(url.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

/** A link on one of OpenAI's own hosts, which the VM may not reach. */
export function isOpenAiHostedImageUrl(raw: string): boolean {
  return (
    isStrictHttpsUrl(raw, REGIONAL_CHATGPT_HOST) ||
    isStrictHttpsUrl(raw, CHATGPT_HOST)
  );
}

export function isAllowedImageUrl(raw: string): boolean {
  return isStrictHttpsUrl(raw, ALLOWED_HOST) || isOpenAiHostedImageUrl(raw);
}

export async function downloadImage(rawUrl: string): Promise<Buffer> {
  if (!isAllowedImageUrl(rawUrl)) {
    throw new ImageDownloadError(
      'This image link is not from ChatGPT, so it was not downloaded. Attach or generate the image in ChatGPT and pass it as the image argument.',
      urlHost(rawUrl) ?? '(not a URL)',
    );
  }

  let response: Response;
  try {
    response = await fetch(rawUrl, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
      headers: { Accept: 'image/*' },
    });
  } catch {
    if (isOpenAiHostedImageUrl(rawUrl)) {
      throw new ImageDownloadError(
        'This ChatGPT account stores its files on servers the xmobile server could not reach from Turkmenistan, so the image was not downloaded. Add this image in the xmobile admin panel instead.',
        null,
        urlHost(rawUrl),
      );
    }
    throw new ImageDownloadError(
      'Could not reach ChatGPT file storage from the xmobile server. Try again in a minute.',
    );
  }
  // A body left unread keeps its connection open until garbage collection.
  const refuse = (message: string): never => {
    response.body?.cancel().catch(() => undefined);
    throw new ImageDownloadError(message);
  };
  if (response.status >= 300 && response.status < 400) {
    refuse('The image link redirected; refused.');
  }
  if (!response.ok || response.body == null) {
    refuse(
      `The image link answered ${response.status}. It may have expired; ask again with the image attached.`,
    );
  }
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_IMAGE_DOWNLOAD_BYTES) {
    refuse('The image is larger than 10 MB.');
  }

  // Counted while streaming: Content-Length can be missing or wrong.
  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      // eslint-disable-next-line no-await-in-loop
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_IMAGE_DOWNLOAD_BYTES) {
        throw new ImageDownloadError('The image is larger than 10 MB.');
      }
      chunks.push(value);
    }
  } catch (error) {
    reader.cancel().catch(() => undefined);
    if (error instanceof ImageDownloadError) throw error;
    throw new ImageDownloadError('The image download was interrupted.');
  }
  return Buffer.concat(chunks);
}
