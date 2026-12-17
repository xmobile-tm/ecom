import { clientCanSendFiles } from '@/lib/mcp/clients';
import {
  callTool,
  listTools,
  ToolAudience,
  ToolContext,
  toolAccess,
  toolScope,
} from '@/lib/mcp/tools';

/**
 * The slice of the Model Context Protocol this server needs: stateless
 * Streamable HTTP with plain JSON answers, tools only. Written here rather than
 * pulled in as the SDK, which brings its own web server stack, so everything
 * that faces the internet is in this repo and short enough to read.
 * https://modelcontextprotocol.io/specification
 */

export const SUPPORTED_PROTOCOL_VERSIONS = [
  '2025-11-25',
  '2025-06-18',
  '2025-03-26',
  '2024-11-05',
];
const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];

const SERVER_INFO = { name: 'xmobile', title: 'xmobile', version: '1.0.0' };

/**
 * Told to the AI once per session. Only the tools the admin allowed are
 * listed, so this says how they fit together rather than what exists.
 */
function instructions({ canSendFiles }: ToolAudience): string {
  return [
    'Tools for the xmobile.com.tm catalog. Find products with search_products (or list_products_without_images), read one with get_product and get_product_images, read a category with get_category, and look up ids with list_categories, list_brands, search_prices and list_dollar_rates. list_recent_changes shows what was changed through AI apps.',
    'Changes go live on the public site at once. Only the changes the admin allowed for this app are offered; the admin can allow more on the Connected AI apps page in the xmobile admin, and they show up in a new chat.',
    'Names and descriptions are given per language: en, ru, tk, tr, and ch, which is the Chärjew dialect of Turkmen, not Chinese.',
    'Deleting takes two calls: the first only returns what would be deleted and a confirmCode. Show that to the user, and pass the confirmCode only after they confirm in the chat.',
    canSendFiles
      ? 'Image arguments must be images from this conversation.'
      : 'Adding or replacing a product or category image needs ChatGPT, which can hand an image from the chat to the server; this app cannot.',
  ].join(' ');
}

type JsonRpcId = string | number;

type JsonRpcRequest = {
  jsonrpc: '2.0';
  id?: JsonRpcId | null;
  method: string;
  params?: Record<string, unknown>;
};

export type JsonRpcResponse =
  | { jsonrpc: '2.0'; id: JsonRpcId | null; result: unknown }
  | {
      jsonrpc: '2.0';
      id: JsonRpcId | null;
      error: { code: number; message: string };
    };

export const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;

export function rpcError(
  id: JsonRpcId | null,
  code: number,
  message: string,
): JsonRpcResponse {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

function isRequest(value: unknown): value is JsonRpcRequest {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const message = value as Record<string, unknown>;
  return (
    message.jsonrpc === '2.0' &&
    typeof message.method === 'string' &&
    (message.id === undefined ||
      typeof message.id === 'string' ||
      typeof message.id === 'number') &&
    (message.params === undefined ||
      (typeof message.params === 'object' &&
        message.params !== null &&
        !Array.isArray(message.params)))
  );
}

/** A JSON-RPC response sent by the client. This server never asks it anything, so it is ignored. */
function isResponse(value: unknown): boolean {
  if (value == null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const message = value as Record<string, unknown>;
  return (
    message.jsonrpc === '2.0' &&
    !('method' in message) &&
    ('result' in message || 'error' in message)
  );
}

/**
 * Answers one JSON-RPC message, or returns null when it needs no answer
 * (notifications and responses). Batches are not accepted (removed from MCP
 * in 2025-06-18).
 */
export async function handleMessage(
  ctx: ToolContext,
  message: unknown,
): Promise<JsonRpcResponse | null> {
  if (!isRequest(message)) {
    if (isResponse(message)) return null;
    return rpcError(null, INVALID_REQUEST, 'Invalid JSON-RPC request');
  }
  if (message.id === undefined) return null;
  const { id } = message;
  const params = message.params ?? {};
  const audience: ToolAudience = {
    canSendFiles: clientCanSendFiles(ctx.principal.client),
    scopes: ctx.principal.scopes,
  };

  switch (message.method) {
    case 'initialize': {
      const requested = params.protocolVersion;
      const protocolVersion =
        typeof requested === 'string' &&
        SUPPORTED_PROTOCOL_VERSIONS.includes(requested)
          ? requested
          : LATEST_PROTOCOL_VERSION;
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: instructions(audience),
        },
      };
    }
    case 'ping':
      return { jsonrpc: '2.0', id, result: {} };
    case 'tools/list':
      return { jsonrpc: '2.0', id, result: { tools: listTools(audience) } };
    case 'tools/call': {
      const { name } = params;
      const access =
        typeof name === 'string' ? toolAccess(name, audience) : 'unknown';
      if (access === 'unknown') {
        return rpcError(id, INVALID_PARAMS, `Unknown tool: ${String(name)}`);
      }
      if (access === 'not_granted') {
        // A tool error rather than a protocol one, so the AI reads why and
        // can tell the user what to do.
        return {
          jsonrpc: '2.0',
          id,
          result: {
            content: [
              {
                type: 'text',
                text: `This connection isn't allowed to use ${String(name)} (it needs the ${toolScope(String(name))} permission). An admin can allow it on the Connected AI apps page in the xmobile admin (Account → Connected AI apps → Permissions); it then works on the next try, and shows up as a tool in a new chat.`,
              },
            ],
            isError: true,
          },
        };
      }
      return {
        jsonrpc: '2.0',
        id,
        result: await callTool(ctx, name as string, params.arguments),
      };
    }
    // Not offered, but some clients list them regardless; empty beats an error.
    case 'resources/list':
      return { jsonrpc: '2.0', id, result: { resources: [] } };
    case 'resources/templates/list':
      return { jsonrpc: '2.0', id, result: { resourceTemplates: [] } };
    case 'prompts/list':
      return { jsonrpc: '2.0', id, result: { prompts: [] } };
    default:
      return rpcError(
        id,
        METHOD_NOT_FOUND,
        `Method not found: ${message.method}`,
      );
  }
}
