import type { McpScope } from '@/lib/mcp/config';
import type { McpPrincipal } from '@/lib/mcp/oauthStore';
import type { NextApiResponse } from 'next';
import { z } from 'zod';

/** What every tool gets: who is calling, the site origin and the response. */
export type ToolContext = {
  principal: McpPrincipal;
  origin: string;
  res: NextApiResponse;
};

export type Content =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string };

export type ToolResult = {
  content: Content[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
};

/** A problem the AI should read and act on, as opposed to a server fault. */
export class ToolError extends Error {}

export type ToolDefinition = {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: {
    readOnlyHint: boolean;
    destructiveHint: boolean;
    idempotentHint: boolean;
    openWorldHint: boolean;
  };
  meta?: Record<string, unknown>;
  /**
   * Takes an image from the conversation, which only ChatGPT can hand over
   * (`openai/fileParams`). Other apps don't see these tools.
   */
  needsFiles?: true;
  /**
   * The scope a connection needs for this tool: every tool that changes the
   * site has one. Tools that only read have none, and every connection gets
   * them.
   */
  scope?: McpScope;
  parse: (args: unknown) => unknown;
  run: (ctx: ToolContext, args: never) => Promise<ToolResult>;
};

export const productIdSchema = z.string().uuid();

export const productIdJson = {
  type: 'string',
  description: 'The product id from search_products.',
};

/** Marks activity log entries written through the MCP server. */
export const VIA_MCP = { via: 'mcp' } as const;

/**
 * A result with `structured` as `structuredContent` and, as the MCP spec
 * asks, also as JSON text after `message`: a client on a protocol version
 * before structured content (2025-03-26 and older), or one that only shows
 * the model text, still gets the ids the other tools need.
 */
export function jsonResult(
  message: string,
  structured: Record<string, unknown>,
): ToolResult {
  return {
    content: [
      { type: 'text', text: message },
      { type: 'text', text: JSON.stringify(structured) },
    ],
    structuredContent: structured,
  };
}
