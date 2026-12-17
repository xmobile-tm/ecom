import type { McpClientConfig } from '@/lib/mcp/clients';
import { MCP_SCOPES, McpScope } from '@/lib/mcp/config';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/dbClient', () => ({ default: {} }));

const chatgpt: McpClientConfig = {
  id: 'c',
  name: 'ChatGPT',
  app: 'chatgpt',
  secretHash: '0'.repeat(64),
  redirectUris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
};
const claude: McpClientConfig = {
  id: 'k',
  name: 'Claude',
  app: 'claude',
  secretHash: '1'.repeat(64),
  redirectUris: ['https://claude.ai/api/mcp/auth_callback'],
};

/** A connection whose admin ticked only images, like every one made before scopes. */
const ctx = {
  principal: {
    grantId: 'g',
    userId: 'u',
    client: chatgpt,
    scopes: ['catalog.images'] as McpScope[],
  },
  origin: 'https://xmobile.example',
  res: {} as never,
};

const READ_TOOLS = [
  'get_category',
  'get_product',
  'get_product_images',
  'list_brands',
  'list_categories',
  'list_deleted_products',
  'list_dollar_rates',
  'list_products_without_images',
  'list_recent_changes',
  'search_prices',
  'search_products',
];
/** The tools added with the category, stock, delete and brand scopes. */
const MANAGEMENT_TOOLS = [
  'move_category',
  'reorder_categories',
  'set_category_popular',
  'set_category_image',
  'remove_category_image',
  'delete_category',
  'set_product_stock',
  'move_products_to_category',
  'delete_product',
  'restore_product',
  'create_brand',
  'rename_brand',
];
const claudeCtx = {
  ...ctx,
  principal: { ...ctx.principal, client: claude },
};

describe('MCP protocol', () => {
  it('offers the image-adding tools only to ChatGPT, which can hand over files', async () => {
    const { handleMessage } = await import('@/lib/mcp/protocol');
    const names = async (context: typeof ctx) => {
      const reply = (await handleMessage(context, {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
      })) as { result: { tools: { name: string }[] } };
      return reply.result.tools.map((tool) => tool.name).sort();
    };
    expect(await names(claudeCtx)).toEqual(
      [...READ_TOOLS, 'remove_product_image', 'reorder_product_images'].sort(),
    );
    expect(await names(ctx)).toContain('add_product_image');
    const call = await handleMessage(claudeCtx, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'add_product_image', arguments: {} },
    });
    expect(call).toMatchObject({ error: { code: -32602 } });
    const init = (await handleMessage(claudeCtx, {
      jsonrpc: '2.0',
      id: 3,
      method: 'initialize',
      params: { protocolVersion: '2025-11-25' },
    })) as { result: { instructions: string } };
    expect(init.result.instructions).toContain('needs ChatGPT');
  });

  it('negotiates the protocol version', async () => {
    const { handleMessage } = await import('@/lib/mcp/protocol');
    const known = await handleMessage(ctx, {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-06-18' },
    });
    expect(known).toMatchObject({
      id: 1,
      result: {
        protocolVersion: '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'xmobile' },
      },
    });
    const unknown = await handleMessage(ctx, {
      jsonrpc: '2.0',
      id: 2,
      method: 'initialize',
      params: { protocolVersion: '1999-01-01' },
    });
    expect(unknown).toMatchObject({
      result: { protocolVersion: '2025-11-25' },
    });
  });

  it('answers nothing to notifications and responses', async () => {
    const { handleMessage } = await import('@/lib/mcp/protocol');
    expect(
      await handleMessage(ctx, {
        jsonrpc: '2.0',
        method: 'notifications/initialized',
      }),
    ).toBeNull();
    expect(
      await handleMessage(ctx, { jsonrpc: '2.0', id: 3, result: {} }),
    ).toBeNull();
  });

  it('rejects malformed messages and unknown methods', async () => {
    const { handleMessage } = await import('@/lib/mcp/protocol');
    expect(await handleMessage(ctx, { id: 1, method: 'ping' })).toMatchObject({
      error: { code: -32600 },
    });
    expect(await handleMessage(ctx, 'ping')).toMatchObject({
      error: { code: -32600 },
    });
    expect(
      await handleMessage(ctx, { jsonrpc: '2.0', id: 4, method: 'sampling/x' }),
    ).toMatchObject({ id: 4, error: { code: -32601 } });
    expect(
      await handleMessage(ctx, {
        jsonrpc: '2.0',
        id: 5,
        method: 'tools/call',
        params: { name: 'drop_database' },
      }),
    ).toMatchObject({ id: 5, error: { code: -32602 } });
  });

  it('lists only the tools the grant allows, and refuses the rest readably', async () => {
    const { handleMessage } = await import('@/lib/mcp/protocol');
    const list = async (scopes: McpScope[]) => {
      const reply = (await handleMessage(
        { ...ctx, principal: { ...ctx.principal, scopes } },
        { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      )) as { result: { tools: { name: string }[] } };
      return reply.result.tools.map((tool) => tool.name).sort();
    };
    expect(await list(['catalog.prices.delete'])).toEqual(
      [...READ_TOOLS, 'delete_price'].sort(),
    );
    const everything = await list([...MCP_SCOPES]);
    expect(everything).toEqual(
      expect.arrayContaining([
        'create_product',
        'update_product',
        'update_product_description',
        'change_product_category',
        'create_price',
        'update_price',
        'delete_price',
        'create_category',
        'add_subcategory',
        'rename_category',
        ...MANAGEMENT_TOOLS,
      ]),
    );
    expect(everything).toHaveLength(
      READ_TOOLS.length + 4 + 10 + MANAGEMENT_TOOLS.length,
    );

    const refused = await handleMessage(ctx, {
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'delete_price', arguments: { priceId: 'x' } },
    });
    expect(refused).toMatchObject({
      id: 2,
      result: {
        isError: true,
        content: [
          {
            type: 'text',
            text: expect.stringContaining('catalog.prices.delete'),
          },
        ],
      },
    });
  });

  it('lists the image tools with honest hints', async () => {
    const { handleMessage } = await import('@/lib/mcp/protocol');
    const reply = (await handleMessage(ctx, {
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/list',
    })) as {
      result: {
        tools: {
          name: string;
          annotations: { readOnlyHint: boolean; destructiveHint: boolean };
          _meta?: Record<string, unknown>;
          inputSchema: { required: string[] };
        }[];
      };
    };
    const tools = new Map(reply.result.tools.map((tool) => [tool.name, tool]));
    expect([...tools.keys()].sort()).toEqual(
      [
        ...READ_TOOLS,
        'add_product_image',
        'remove_product_image',
        'reorder_product_images',
        'replace_product_image',
      ].sort(),
    );
    READ_TOOLS.forEach((name) => {
      expect(tools.get(name)!.annotations.readOnlyHint).toBe(true);
    });
    expect(tools.get('search_products')!.annotations.readOnlyHint).toBe(true);
    expect(tools.get('get_product_images')!.annotations.readOnlyHint).toBe(
      true,
    );
    ['add_product_image', 'reorder_product_images'].forEach((name) => {
      expect(tools.get(name)!.annotations).toMatchObject({
        readOnlyHint: false,
        destructiveHint: false,
      });
    });
    ['remove_product_image', 'replace_product_image'].forEach((name) => {
      expect(tools.get(name)!.annotations.destructiveHint).toBe(true);
    });
    ['add_product_image', 'replace_product_image'].forEach((name) => {
      expect(tools.get(name)).toMatchObject({
        _meta: { 'openai/fileParams': ['image'] },
      });
    });
  });

  it('offers category images to Claude only as a removal, and marks deletes destructive', async () => {
    const { handleMessage } = await import('@/lib/mcp/protocol');
    const { scopeLabelKey } = await import('@/lib/mcp/scopeLabels');
    const list = async (context: typeof ctx, scopes: McpScope[]) => {
      const reply = (await handleMessage(
        { ...context, principal: { ...context.principal, scopes } },
        { jsonrpc: '2.0', id: 1, method: 'tools/list' },
      )) as {
        result: {
          tools: {
            name: string;
            annotations: { destructiveHint: boolean };
            _meta?: Record<string, unknown>;
          }[];
        };
      };
      return new Map(reply.result.tools.map((tool) => [tool.name, tool]));
    };
    const chatTools = await list(ctx, ['catalog.categories.images']);
    expect(chatTools.get('set_category_image')).toMatchObject({
      _meta: { 'openai/fileParams': ['image'] },
    });
    expect(chatTools.has('remove_category_image')).toBe(true);
    const claudeTools = await list(claudeCtx, ['catalog.categories.images']);
    expect(claudeTools.has('set_category_image')).toBe(false);
    expect(claudeTools.has('remove_category_image')).toBe(true);
    expect(scopeLabelKey('catalog.categories.images', false)).toBe(
      'mcpScopeCategoriesImagesNoUploads',
    );
    expect(scopeLabelKey('catalog.categories.images', true)).toBe(
      'mcpScopeCategoriesImages',
    );

    const deletes = await list(ctx, [
      'catalog.categories.delete',
      'catalog.products.delete',
    ]);
    ['delete_category', 'delete_product'].forEach((name) => {
      expect(deletes.get(name)!.annotations.destructiveHint).toBe(true);
    });
    expect(deletes.get('restore_product')!.annotations.destructiveHint).toBe(
      false,
    );
  });

  it('returns bad arguments as a tool error the model can read', async () => {
    const { handleMessage } = await import('@/lib/mcp/protocol');
    const reply = await handleMessage(ctx, {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: { name: 'get_product_images', arguments: { productId: 'x' } },
    });
    expect(reply).toMatchObject({
      id: 7,
      result: { isError: true, content: [{ type: 'text' }] },
    });
  });
});
