import { downloadImage, ImageDownloadError } from '@/lib/mcp/imageDownload';
import { ToolError } from '@/lib/mcp/toolKit';
import { z } from 'zod';

/**
 * Images handed over from the chat. Only ChatGPT can: it puts a short-lived
 * link in each parameter its tool lists in `openai/fileParams`, and the tools
 * that take one are marked `needsFiles`, so other apps don't see them.
 */

/** What ChatGPT puts in a parameter listed in `openai/fileParams`. */
export const fileParamSchema = z.object({
  download_url: z.string().max(4000),
  file_id: z.string().max(500),
  mime_type: z.string().max(200).optional(),
  file_name: z.string().max(500).optional(),
});

export type ChatFile = z.infer<typeof fileParamSchema>;

export const fileParamJson = {
  type: 'object',
  description:
    'An image from this conversation: one the user attached or one you generated.',
  properties: {
    download_url: { type: 'string' },
    file_id: { type: 'string' },
    mime_type: { type: 'string' },
    file_name: { type: 'string' },
  },
  required: ['download_url', 'file_id'],
  additionalProperties: false,
};

/** The file's bytes, or a ToolError the AI can read. */
export async function downloadChatFile(file: ChatFile): Promise<Buffer> {
  try {
    return await downloadImage(file.download_url);
  } catch (error) {
    if (error instanceof ImageDownloadError) {
      if (error.unreachableHost != null) {
        // A known ChatGPT host the VM can't connect to: expected, not an alert.
        console.warn(
          '[mcp] ChatGPT image link on a host the VM cannot reach',
          error.unreachableHost,
        );
      }
      if (error.refusedHost != null) {
        // Reaches Slack in production: either ChatGPT moved its file storage,
        // and the allowlist needs the new host, or someone is probing.
        console.error('[mcp] refused an image link on host', error.refusedHost);
      }
      throw new ToolError(error.message);
    }
    throw error;
  }
}
