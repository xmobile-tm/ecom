import dbClient from '@/lib/dbClient';
import { invocation, readOnly } from '@/lib/mcp/catalogKit';
import { jsonResult, ToolDefinition, VIA_MCP } from '@/lib/mcp/toolKit';
import { AdminActivityEntity, Prisma } from '@prisma/client';
import { z } from 'zod';

/**
 * The admin activity log, read back, so a staff member can ask the AI what
 * it (or anyone) changed. Entries written through these tools carry
 * `via: "mcp"`. Catalog changes only: order entries can hold a customer's
 * cancellation reason, and every connection may read this, whatever its
 * scopes, so they are never returned.
 */

const ENTITIES = [
  'PRODUCT',
  'PRICE',
  'CURRENCY_RATE',
  'CATEGORY',
  'BANNER',
  'BRAND',
  'COLOR',
] as const satisfies readonly AdminActivityEntity[];

const args = z
  .object({
    madeBy: z.enum(['ai', 'anyone']).optional(),
    entity: z.enum(ENTITIES).optional(),
    since: z.string().datetime({ offset: true }).optional(),
    limit: z.number().int().min(1).max(50).optional(),
  })
  .strict();

export const activityTools: ToolDefinition[] = [
  {
    name: 'list_recent_changes',
    title: 'List recent changes',
    description:
      'Recent changes to the xmobile catalog (not orders) from the admin activity log, newest first: who made each, when, to what, and what changed. By default only the changes made through AI apps like this one; madeBy "anyone" includes the ones staff made in the admin panel.',
    inputSchema: {
      type: 'object',
      properties: {
        madeBy: {
          type: 'string',
          enum: ['ai', 'anyone'],
          description: 'Default "ai".',
        },
        entity: {
          type: 'string',
          enum: ENTITIES,
          description: 'Only changes to this kind of thing.',
        },
        since: {
          type: 'string',
          description:
            'Only changes at or after this time, ISO 8601 with a time zone, e.g. 2026-12-18T00:00:00+05:00.',
        },
        limit: {
          type: 'integer',
          minimum: 1,
          maximum: 50,
          description: 'At most this many (default 20).',
        },
      },
      additionalProperties: false,
    },
    annotations: readOnly,
    meta: invocation('Reading the activity log…', 'Read the activity log'),
    parse: (input) => args.parse(input ?? {}),
    run: async (_ctx, input: z.infer<typeof args>) => {
      const where: Prisma.AdminActivityWhereInput = {
        ...((input.madeBy ?? 'ai') === 'ai'
          ? { meta: { path: ['via'], equals: VIA_MCP.via } }
          : {}),
        entity: input.entity ?? { in: [...ENTITIES] },
        // A declined suggestion changed nothing.
        action: { not: 'DECLINE' },
        ...(input.since != null
          ? { createdAt: { gte: new Date(input.since) } }
          : {}),
      };
      const rows = await dbClient.adminActivity.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: input.limit ?? 20,
        select: {
          createdAt: true,
          userName: true,
          entity: true,
          action: true,
          entityId: true,
          meta: true,
        },
      });
      const changes = rows.map((row) => {
        const meta = (row.meta ?? {}) as Record<string, unknown>;
        const { via, ...details } = meta;
        return {
          at: row.createdAt.toISOString(),
          by: row.userName,
          throughAi: via === VIA_MCP.via,
          entity: row.entity,
          action: row.action,
          entityId: row.entityId,
          details,
        };
      });
      return jsonResult(
        changes.length === 0
          ? 'No changes matched.'
          : `${changes.length} change(s), newest first.`,
        { changes },
      );
    },
  },
];
