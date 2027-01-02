import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { NextApiRequest, NextApiResponse } from 'next';
import { PrismaClient, UserRole } from '@prisma/client';
import { createMocks, RequestMethod } from 'node-mocks-http';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { resetPrismaGlobalSingleton } from './helpers/reset-prisma-global';
import { createStaffPrincipal, StaffPrincipal } from './shared/staff-token';
import {
  prepareIntegrationWorker,
  teardownIntegrationWorker,
} from './shared/worker-env';

const ORIGIN = 'https://xmobile.test';
const REDIRECT = 'https://chatgpt.com/connector_platform_oauth_redirect';
const CLAUDE_REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const GEMINI_REDIRECT =
  'https://oauth-redirect.googleusercontent.com/r/xmobile-test';
const FILE_URL =
  'https://oaisdmntprseasia.blob.core.windows.net/files/generated.png?sig=x';

type Handler = (req: NextApiRequest, res: NextApiResponse) => unknown;

type Reply = {
  status: number;
  headers: Record<string, unknown>;
  json: Record<string, unknown>;
};

async function call(
  modulePath: string,
  options: {
    method: RequestMethod;
    headers?: Record<string, string>;
    body?: unknown;
    query?: Record<string, string>;
  },
): Promise<Reply> {
  const handler = (await import(/* @vite-ignore */ modulePath))
    .default as Handler;
  const { req, res } = createMocks({
    method: options.method,
    headers: options.headers ?? {},
    body: options.body as never,
    query: options.query ?? {},
  });
  Object.assign(res, { revalidate: vi.fn().mockResolvedValue(undefined) });
  await handler(
    req as unknown as NextApiRequest,
    res as unknown as NextApiResponse,
  );
  const raw = res._getData() as string;
  return {
    status: res._getStatusCode(),
    headers: res._getHeaders(),
    json: raw ? (JSON.parse(raw) as Record<string, unknown>) : {},
  };
}

const sha256 = (value: string) =>
  crypto.createHash('sha256').update(value).digest('hex');

function pkcePair() {
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto
    .createHash('sha256')
    .update(verifier)
    .digest('base64url');
  return { verifier, challenge };
}

let rpcId = 0;
async function rpc(
  accessToken: string | null,
  method: string,
  params?: Record<string, unknown>,
  extraHeaders: Record<string, string> = {},
): Promise<Reply> {
  rpcId += 1;
  return call('@/pages/api/mcp/index.page', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(accessToken != null
        ? { authorization: `Bearer ${accessToken}` }
        : {}),
      ...extraHeaders,
    },
    body: { jsonrpc: '2.0', id: rpcId, method, ...(params ? { params } : {}) },
  });
}

type ToolReply = {
  isError?: boolean;
  content: { type: string; text?: string; data?: string; mimeType?: string }[];
  structuredContent?: {
    images?: { key: string; position: number; isMain: boolean }[];
    results?: { productId: string }[];
  };
};

async function tool(
  accessToken: string,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolReply> {
  const reply = await rpc(accessToken, 'tools/call', { name, arguments: args });
  expect(reply.status).toBe(200);
  return (reply.json as { result: ToolReply }).result;
}

describe('MCP server and its OAuth flow (integration)', () => {
  let prisma: PrismaClient;
  let categoryId: string;
  let brandId: string;
  let root: string;
  let superuser: StaffPrincipal;
  let admin: StaffPrincipal;
  let customer: StaffPrincipal;
  let clientId: string;
  let clientSecret: string;
  let other: { client_id: string; client_secret: string };
  type AppClient = {
    client_id: string;
    client_secret: string;
    redirect: string;
  };
  let claude: AppClient;
  let gemini: AppClient;
  let clientsEnv: string;
  let productId: string;
  let tokens: { access_token: string; refresh_token: string };
  let pngBytes: Buffer;

  async function authorize(
    principal: StaffPrincipal,
    challenge: string,
    extra: Record<string, string | undefined> = {},
  ): Promise<Reply> {
    return call('@/pages/api/mcp/oauth/approve.page', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${principal.accessToken}`,
      },
      body: {
        response_type: 'code',
        client_id: clientId,
        redirect_uri: REDIRECT,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state: 'state-123',
        resource: `${ORIGIN}/api/mcp`,
        decision: 'approve',
        granted_scope: 'catalog.images',
        ...extra,
      },
    });
  }

  async function exchange(
    code: string,
    verifier: string,
    client: { client_id: string; client_secret?: string } = {
      client_id: clientId,
      client_secret: clientSecret,
    },
  ): Promise<Reply> {
    return call('@/pages/api/mcp/oauth/token.page', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: {
        grant_type: 'authorization_code',
        code,
        code_verifier: verifier,
        redirect_uri: REDIRECT,
        resource: `${ORIGIN}/api/mcp`,
        ...client,
      },
    });
  }

  async function connect(principal: StaffPrincipal) {
    const { verifier, challenge } = pkcePair();
    const approved = await authorize(principal, challenge);
    const code = new URL(approved.json.redirectTo as string).searchParams.get(
      'code',
    )!;
    const exchanged = await exchange(code, verifier);
    expect(exchanged.status).toBe(200);
    return exchanged.json as { access_token: string; refresh_token: string };
  }

  beforeAll(async () => {
    const { databaseUrl, catalog } = await prepareIntegrationWorker();
    categoryId = catalog.categoryId;
    brandId = catalog.brandId;
    prisma = new PrismaClient({ datasources: { db: { url: databaseUrl } } });
    await prisma.$connect();

    root = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-int-'));
    vi.stubEnv('MCP_ENABLED', 'true');
    vi.stubEnv('MCP_PUBLIC_ORIGIN', ORIGIN);
    vi.stubEnv('PRODUCT_IMAGES_DIR', path.join(root, 'products'));
    vi.stubEnv('COMPRESSED_PRODUCT_IMAGES_DIR', path.join(root, 'compressed'));
    vi.stubEnv('CATEGORY_IMAGES_DIR', path.join(root, 'categories'));

    // Clients come from MCP_CLIENTS, the way `yarn mcp:create-client-*` makes them.
    const { newClientEntry } = await import('@/lib/mcp/clients');
    const main = newClientEntry({ name: 'ChatGPT', redirectUris: [REDIRECT] });
    const second = newClientEntry({ name: 'Other', redirectUris: [REDIRECT] });
    clientId = main.entry.id;
    clientSecret = main.secret;
    other = { client_id: second.entry.id, client_secret: second.secret };
    const claudeEntry = newClientEntry({
      name: 'Claude',
      redirectUris: [CLAUDE_REDIRECT],
    });
    const geminiEntry = newClientEntry({
      name: 'Gemini',
      redirectUris: [GEMINI_REDIRECT],
    });
    claude = {
      client_id: claudeEntry.entry.id,
      client_secret: claudeEntry.secret,
      redirect: CLAUDE_REDIRECT,
    };
    gemini = {
      client_id: geminiEntry.entry.id,
      client_secret: geminiEntry.secret,
      redirect: GEMINI_REDIRECT,
    };
    clientsEnv = JSON.stringify([
      main.entry,
      second.entry,
      claudeEntry.entry,
      geminiEntry.entry,
    ]);
    vi.stubEnv('MCP_CLIENTS', clientsEnv);

    superuser = await createStaffPrincipal(prisma, UserRole.SUPERUSER);
    admin = await createStaffPrincipal(prisma, UserRole.ADMIN);
    customer = await createStaffPrincipal(prisma, UserRole.FREE);

    const { storeProductImage } = await import('@/lib/productImages');
    const image = (r: number) =>
      sharp({
        create: {
          width: 400,
          height: 400,
          channels: 3,
          background: { r, g: 0, b: 0 },
        },
      })
        .png()
        .toBuffer();
    const existing = [
      await storeProductImage(await image(10)),
      await storeProductImage(await image(200)),
    ];
    pngBytes = await image(90);
    const product = await prisma.product.create({
      data: {
        slug: `mcp-phone-${Date.now()}`,
        name: JSON.stringify({ ru: 'Zorbaphone', en: 'Zorbaphone Ultra' }),
        categoryId,
        imgUrls: existing,
      },
    });
    productId = product.id;
  }, 180_000);

  afterAll(async () => {
    await prisma.product.deleteMany({ where: { id: productId } });
    await prisma.user.deleteMany({
      where: {
        id: {
          in: [superuser?.userId, admin?.userId, customer?.userId].filter(
            Boolean,
          ),
        },
      },
    });
    await prisma?.$disconnect();
    await resetPrismaGlobalSingleton();
    teardownIntegrationWorker();
    vi.unstubAllGlobals();
    fs.rmSync(root, { recursive: true, force: true });
  });

  describe('discovery and registration', () => {
    it('publishes metadata pointing at this origin', async () => {
      const resource = await call(
        '@/pages/api/mcp/well-known/protected-resource.page',
        { method: 'GET' },
      );
      expect(resource.json).toMatchObject({
        resource: `${ORIGIN}/api/mcp`,
        authorization_servers: [ORIGIN],
      });
      const server = await call(
        '@/pages/api/mcp/well-known/authorization-server.page',
        { method: 'GET' },
      );
      expect(server.json).toMatchObject({
        issuer: ORIGIN,
        authorization_endpoint: `${ORIGIN}/oauth/authorize`,
        code_challenge_methods_supported: ['S256'],
      });
    });

    it('names a registration endpoint (Gemini needs one) that registers nothing', async () => {
      const server = await call(
        '@/pages/api/mcp/well-known/authorization-server.page',
        { method: 'GET' },
      );
      expect(server.json.registration_endpoint).toBe(
        `${ORIGIN}/api/mcp/oauth/register`,
      );
      const registered = await call('@/pages/api/mcp/oauth/register.page', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: { client_name: 'ChatGPT', redirect_uris: [REDIRECT] },
      });
      expect(registered.status).toBe(400);
      expect(registered.json.error).toBe('invalid_client_metadata');
      expect(JSON.stringify(registered.json)).not.toContain('client_id');
      expect(server.json.token_endpoint_auth_methods_supported).toEqual([
        'client_secret_post',
        'client_secret_basic',
      ]);
    });

    it('makes client entries only for allowed redirects, without the secret', async () => {
      const { newClientEntry } = await import('@/lib/mcp/clients');
      expect(() =>
        newClientEntry({
          name: 'x',
          redirectUris: ['https://evil.example/cb'],
        }),
      ).toThrow();
      const { entry, secret } = newClientEntry({
        name: 'It\'s "ChatGPT"',
        redirectUris: [REDIRECT],
      });
      expect(JSON.stringify(entry)).not.toContain(secret);
      // Safe inside the single-quoted .env line.
      expect(entry.name).toBe('Its ChatGPT');
    });
  });

  describe('authorization', () => {
    it('lets only staff approve', async () => {
      const { challenge } = pkcePair();
      const refused = await authorize(customer, challenge);
      expect(refused.status).toBe(403);
      expect(refused.json.error).toBe('access_denied');
      expect(refused.json.redirectTo).toBeUndefined();
      const live = await connect(admin);
      expect((await rpc(live.access_token, 'ping')).status).toBe(200);
    });

    it('refuses a Helper: approving, and trading a code', async () => {
      const helper = await createStaffPrincipal(prisma, UserRole.HELPER);
      try {
        const { challenge, verifier } = pkcePair();
        const refused = await authorize(helper, challenge);
        expect(refused.status).toBe(403);
        expect(refused.json.error).toBe('access_denied');

        // Approved as an Admin, demoted before the app trades the code.
        const setGrade = (grade: UserRole) =>
          prisma.user.update({
            where: { id: helper.userId },
            data: { grade },
          });
        await setGrade(UserRole.ADMIN);
        const approved = await authorize(helper, challenge);
        const code = new URL(
          approved.json.redirectTo as string,
        ).searchParams.get('code')!;
        await setGrade(UserRole.HELPER);
        const traded = await exchange(code, verifier);
        expect(traded.status).toBe(400);
        expect(traded.json.error).toBe('invalid_grant');

        const listed = await call('@/pages/api/mcp/grants.page', {
          method: 'GET',
          headers: { authorization: `Bearer ${helper.accessToken}` },
        });
        expect(listed.status).toBe(401);
        expect(listed.json.data).toBeUndefined();
      } finally {
        await prisma.user.delete({ where: { id: helper.userId } });
      }
    });

    it('stops a live connection once its Admin becomes a Helper', async () => {
      const demoted = await createStaffPrincipal(prisma, UserRole.ADMIN);
      try {
        const { access_token: accessToken } = await connect(demoted);
        expect((await rpc(accessToken, 'ping')).status).toBe(200);
        await prisma.user.update({
          where: { id: demoted.userId },
          data: { grade: UserRole.HELPER },
        });
        expect((await rpc(accessToken, 'ping')).status).toBe(401);
      } finally {
        await prisma.user.delete({ where: { id: demoted.userId } });
      }
    });

    it('refuses plain PKCE and an unregistered redirect', async () => {
      const { challenge } = pkcePair();
      const plain = await authorize(superuser, challenge, {
        code_challenge_method: 'plain',
      });
      // The client and redirect are fine, so the error goes back to them.
      expect(plain.status).toBe(200);
      const plainUrl = new URL(plain.json.redirectTo as string);
      expect(plainUrl.searchParams.get('error')).toBe('invalid_request');
      expect(plainUrl.searchParams.get('code')).toBeNull();
      const otherRedirect = await authorize(superuser, challenge, {
        redirect_uri: 'https://chatgpt.com/somewhere-else',
      });
      expect(otherRedirect.status).toBe(400);
    });

    it('refuses a client that is not in MCP_CLIENTS', async () => {
      const { challenge } = pkcePair();
      const reply = await authorize(superuser, challenge, {
        client_id: 'xmcp_client_unknown',
      });
      expect(reply.status).toBe(400);
      expect(reply.json.error).toBe('invalid_client');
    });

    it('needs the client secret to trade a code', async () => {
      const { verifier, challenge } = pkcePair();
      const approved = await authorize(superuser, challenge);
      const code = new URL(approved.json.redirectTo as string).searchParams.get(
        'code',
      )!;
      const noSecret = await exchange(code, verifier, { client_id: clientId });
      expect(noSecret.status).toBe(401);
      expect(noSecret.json.error).toBe('invalid_client');
      // RFC 6749 section 5.2: a 401 names the scheme to authenticate with.
      expect(noSecret.headers['www-authenticate']).toMatch(/^Basic /);
      const wrongSecret = await exchange(code, verifier, {
        client_id: clientId,
        client_secret: other.client_secret,
      });
      expect(wrongSecret.status).toBe(401);
      expect(wrongSecret.headers['www-authenticate']).toMatch(/^Basic /);
    });

    it('stores nothing until a code is traded, and refuses an altered code', async () => {
      const before = await prisma.mcpGrant.count();
      const { verifier, challenge } = pkcePair();
      const approved = await authorize(superuser, challenge);
      expect(await prisma.mcpGrant.count()).toBe(before);
      const code = new URL(approved.json.redirectTo as string).searchParams.get(
        'code',
      )!;
      // A middle character: the last one can carry only padding bits.
      const mid = Math.floor(code.length / 2);
      const flipped = code[mid] === 'A' ? 'B' : 'A';
      const altered = await exchange(
        `${code.slice(0, mid)}${flipped}${code.slice(mid + 1)}`,
        verifier,
      );
      expect(altered.json.error).toBe('invalid_grant');
      expect(await prisma.mcpGrant.count()).toBe(before);
      expect((await exchange(code, verifier)).status).toBe(200);
    });

    it('denies only for a signed-in user, and returns to the client', async () => {
      const { challenge } = pkcePair();
      // Without a login nobody can have the server sign an access_denied
      // for some client and state.
      const anonymous = await authorize(
        { ...superuser, accessToken: 'nope' },
        challenge,
        { decision: 'deny' },
      );
      expect(anonymous.status).toBe(401);
      expect(anonymous.json.redirectTo).toBeUndefined();
      // Any signed-in user may cancel; the page offers it to non-staff.
      const reply = await authorize(customer, challenge, { decision: 'deny' });
      const url = new URL(reply.json.redirectTo as string);
      expect(url.searchParams.get('error')).toBe('access_denied');
      expect(url.searchParams.get('code')).toBeNull();
    });

    it('trades a code for tokens only with the right verifier, once', async () => {
      const { verifier, challenge } = pkcePair();
      const approved = await authorize(superuser, challenge);
      const redirect = new URL(approved.json.redirectTo as string);
      expect(redirect.origin + redirect.pathname).toBe(REDIRECT);
      expect(redirect.searchParams.get('state')).toBe('state-123');
      expect(redirect.searchParams.get('iss')).toBe(ORIGIN);
      const code = redirect.searchParams.get('code')!;

      const wrong = await exchange(code, pkcePair().verifier);
      expect(wrong.json.error).toBe('invalid_grant');

      const ok = await exchange(code, verifier);
      expect(ok.status).toBe(200);
      expect(ok.json).toMatchObject({ token_type: 'Bearer', expires_in: 900 });
      tokens = ok.json as typeof tokens;
      expect(tokens.access_token.startsWith('xmcp_at_')).toBe(true);

      const stored = await prisma.mcpGrant.findFirst({
        where: { userId: superuser.userId },
      });
      expect(JSON.stringify(stored)).not.toContain(tokens.access_token);
    });

    it('answers a repeated code trade with the same pair, only briefly', async () => {
      const { verifier, challenge } = pkcePair();
      const approved = await authorize(superuser, challenge);
      const code = new URL(approved.json.redirectTo as string).searchParams.get(
        'code',
      )!;
      const first = (await exchange(code, verifier)).json as typeof tokens;
      expect((await rpc(first.access_token, 'ping')).status).toBe(200);
      // Its answer was lost, or it went out twice: same pair, nothing replaced.
      const again = await exchange(code, verifier);
      expect(again.status).toBe(200);
      expect(again.json.access_token).toBe(first.access_token);
      expect(again.json.refresh_token).toBe(first.refresh_token);
      expect(again.json.expires_in).toBeLessThanOrEqual(900);
      expect((await rpc(first.access_token, 'ping')).status).toBe(200);
      // Six minutes on, the code coming back means it leaked.
      await prisma.mcpGrant.update({
        where: { accessTokenHash: sha256(first.access_token) },
        data: { createdAt: new Date(Date.now() - 360_000) },
      });
      expect((await exchange(code, verifier)).json.error).toBe('invalid_grant');
      expect((await rpc(first.access_token, 'ping')).status).toBe(401);
    });

    it('trades only the exact code it issued, so a code buys one grant', async () => {
      const { verifier, challenge } = pkcePair();
      const approved = await authorize(superuser, challenge);
      const code = new URL(approved.json.redirectTo as string).searchParams.get(
        'code',
      )!;
      const first = (await exchange(code, verifier)).json as typeof tokens;
      const before = await prisma.mcpGrant.count();
      // Each decodes to the same sealed approval, but hashes differently.
      const variants = [`${code}=`, `${code}==`, `${code}!`];
      const replies = await Promise.all(
        variants.map((variant) => exchange(variant, verifier)),
      );
      replies.forEach((reply) => {
        expect(reply.json.error).toBe('invalid_grant');
      });
      expect(await prisma.mcpGrant.count()).toBe(before);
      expect((await rpc(first.access_token, 'ping')).status).toBe(200);
    });

    it('answers two trades of one code racing with the same pair', async () => {
      const { verifier, challenge } = pkcePair();
      const approved = await authorize(superuser, challenge);
      const code = new URL(approved.json.redirectTo as string).searchParams.get(
        'code',
      )!;
      const [a, b] = await Promise.all([
        exchange(code, verifier),
        exchange(code, verifier),
      ]);
      expect([a.status, b.status]).toEqual([200, 200]);
      expect(a.json.access_token).toBe(b.json.access_token);
      expect(
        await prisma.mcpGrant.count({
          where: { accessTokenHash: sha256(a.json.access_token as string) },
        }),
      ).toBe(1);
      expect((await rpc(a.json.access_token as string, 'ping')).status).toBe(
        200,
      );
    });

    it('ends the connection when a spent code comes back without its verifier', async () => {
      const { verifier, challenge } = pkcePair();
      const approved = await authorize(superuser, challenge);
      const code = new URL(approved.json.redirectTo as string).searchParams.get(
        'code',
      )!;
      const live = (await exchange(code, verifier)).json.access_token as string;
      const replay = await exchange(code, pkcePair().verifier);
      expect(replay.json.error).toBe('invalid_grant');
      expect((await rpc(live, 'ping')).status).toBe(401);
    });

    it('sends errors to the client once its redirect checks out', async () => {
      const { OAuthError, validateAuthorizeRequest } = await import(
        '@/lib/mcp/oauthStore'
      );
      const { challenge } = pkcePair();
      const base = {
        response_type: 'code',
        client_id: clientId,
        redirect_uri: REDIRECT,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        state: 'state-123',
      };
      const scope = await validateAuthorizeRequest(ORIGIN, {
        ...base,
        scope: 'catalog.images offline_access',
      }).catch((error: unknown) => error);
      expect(scope).toBeInstanceOf(OAuthError);
      const url = new URL(
        (scope as InstanceType<typeof OAuthError>).redirectTo!,
      );
      expect(url.origin + url.pathname).toBe(REDIRECT);
      expect(url.searchParams.get('error')).toBe('invalid_scope');
      expect(url.searchParams.get('state')).toBe('state-123');
      expect(url.searchParams.get('iss')).toBe(ORIGIN);
      expect(url.searchParams.get('code')).toBeNull();

      const longState = await validateAuthorizeRequest(ORIGIN, {
        ...base,
        state: 'x'.repeat(1001),
      }).catch((error: unknown) => error);
      const longUrl = new URL(
        (longState as InstanceType<typeof OAuthError>).redirectTo!,
      );
      expect(longUrl.searchParams.get('error')).toBe('invalid_request');
      expect(longUrl.searchParams.get('state')).toBeNull();

      // Before the redirect is confirmed, nothing is sent anywhere.
      const unregistered = await validateAuthorizeRequest(ORIGIN, {
        ...base,
        scope: 'nope',
        redirect_uri: 'https://chatgpt.com/somewhere-else',
      }).catch((error: unknown) => error);
      expect(unregistered).toBeInstanceOf(OAuthError);
      expect(
        (unregistered as InstanceType<typeof OAuthError>).redirectTo,
      ).toBeNull();
    });

    it('ignores a spent code posted under another client', async () => {
      const { verifier, challenge } = pkcePair();
      const approved = await authorize(superuser, challenge);
      const code = new URL(approved.json.redirectTo as string).searchParams.get(
        'code',
      )!;
      const live = (await exchange(code, verifier)).json.access_token as string;
      const replay = await exchange(code, verifier, other);
      expect(replay.json.error).toBe('invalid_grant');
      expect((await rpc(live, 'ping')).status).toBe(200);
    });
  });

  describe('the MCP endpoint', () => {
    it('challenges a request without a token', async () => {
      const reply = await rpc(null, 'initialize');
      expect(reply.status).toBe(401);
      expect(reply.headers['www-authenticate']).toContain(
        `resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource/api/mcp"`,
      );
      const bad = await rpc('xmcp_at_forged', 'initialize');
      expect(bad.status).toBe(401);
      expect(bad.headers['www-authenticate']).toContain('invalid_token');
    });

    it('reads the auth scheme in any case', async () => {
      const reply = await call('@/pages/api/mcp/index.page', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `bearer ${tokens.access_token}`,
        },
        body: { jsonrpc: '2.0', id: 1, method: 'ping' },
      });
      expect(reply.status).toBe(200);
    });

    it('refuses calls from a web page', async () => {
      const reply = await rpc(tokens.access_token, 'ping', undefined, {
        origin: 'https://evil.example',
      });
      expect(reply.status).toBe(403);
    });

    it('initializes and lists tools', async () => {
      const init = await rpc(tokens.access_token, 'initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'test', version: '1' },
      });
      expect(init.json).toMatchObject({
        result: { protocolVersion: '2025-06-18' },
      });
      const initialized = await call('@/pages/api/mcp/index.page', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${tokens.access_token}`,
        },
        body: { jsonrpc: '2.0', method: 'notifications/initialized' },
      });
      expect(initialized.status).toBe(202);
      const list = await rpc(tokens.access_token, 'tools/list');
      expect(
        (list.json as { result: { tools: unknown[] } }).result.tools,
      ).toHaveLength(15);
    });

    it('finds the product and shows its images with previews', async () => {
      const found = await tool(tokens.access_token, 'search_products', {
        query: 'zorbaphone',
      });
      expect(found.structuredContent?.results?.[0]?.productId).toBe(productId);
      // The same data as text, for clients that never pass structuredContent
      // to the model.
      expect(JSON.parse(found.content[1].text!)).toEqual(
        found.structuredContent,
      );

      const images = await tool(tokens.access_token, 'get_product_images', {
        productId,
      });
      expect(images.structuredContent?.images).toHaveLength(2);
      expect(images.structuredContent?.images?.[0].key).toMatch(
        /^mcp-.*\.png$/,
      );
      const previews = images.content.filter((c) => c.type === 'image');
      expect(previews).toHaveLength(2);
      // Thumbnails are encoded as WebP, so the previews come back as WebP.
      expect(previews.map((c) => c.mimeType)).toEqual([
        'image/webp',
        'image/webp',
      ]);
      expect(JSON.stringify(images)).not.toContain(root);
    });

    it('adds a ChatGPT image as the main image and logs it', async () => {
      const fetchMock = vi
        .fn()
        .mockResolvedValue(
          new Response(new Uint8Array(pngBytes), { status: 200 }),
        );
      vi.stubGlobal('fetch', fetchMock);
      const added = await tool(tokens.access_token, 'add_product_image', {
        productId,
        image: { download_url: FILE_URL, file_id: 'sediment://file_1' },
        position: 1,
      });
      expect(added.isError).toBeUndefined();
      expect(fetchMock).toHaveBeenCalledWith(FILE_URL, expect.anything());
      const product = await prisma.product.findUniqueOrThrow({
        where: { id: productId },
      });
      expect(product.imgUrls).toHaveLength(3);
      expect(fs.existsSync(product.imgUrls[0])).toBe(true);
      expect(added.structuredContent?.images?.[0].isMain).toBe(true);

      await vi.waitFor(async () => {
        const row = await prisma.adminActivity.findFirst({
          where: { entityId: productId, userId: superuser.userId },
          orderBy: { createdAt: 'desc' },
        });
        expect(row?.meta).toMatchObject({ via: 'mcp', imagesAdded: 1 });
      });
    });

    it('never downloads from a host outside the allowlist', async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal('fetch', fetchMock);
      const refused = await tool(tokens.access_token, 'add_product_image', {
        productId,
        image: { download_url: 'http://169.254.169.254/latest', file_id: 'x' },
      });
      expect(refused.isError).toBe(true);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('rejects a file that is not an image and leaves nothing behind', async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(new Response('<svg/>', { status: 200 })),
      );
      const before = fs.readdirSync(path.join(root, 'products')).length;
      const refused = await tool(tokens.access_token, 'add_product_image', {
        productId,
        image: { download_url: FILE_URL, file_id: 'x' },
      });
      expect(refused.isError).toBe(true);
      expect(fs.readdirSync(path.join(root, 'products'))).toHaveLength(before);
    });

    it('reorders only when given exactly the current set', async () => {
      const { imgUrls } = await prisma.product.findUniqueOrThrow({
        where: { id: productId },
      });
      const keys = imgUrls.map((stored) => path.basename(stored));
      const partial = await tool(
        tokens.access_token,
        'reorder_product_images',
        {
          productId,
          imageKeys: keys.slice(1),
        },
      );
      expect(partial.isError).toBe(true);
      const foreign = await tool(
        tokens.access_token,
        'reorder_product_images',
        {
          productId,
          imageKeys: [...keys.slice(1), 'https://evil.example/x.png'],
        },
      );
      expect(foreign.isError).toBe(true);

      const reversed = await tool(
        tokens.access_token,
        'reorder_product_images',
        { productId, imageKeys: [...keys].reverse() },
      );
      expect(reversed.isError).toBeUndefined();
      const after = await prisma.product.findUniqueOrThrow({
        where: { id: productId },
      });
      expect(after.imgUrls).toEqual([...imgUrls].reverse());
    });

    it('replaces in place and removes, deleting files no product uses', async () => {
      const { createCompressedImgUrl } = await import('@/lib/productImages');
      const onDisk = (stored: string) =>
        [
          stored,
          createCompressedImgUrl(stored, 'bad')!,
          createCompressedImgUrl(stored, 'good')!,
        ].map((file) => fs.existsSync(file));
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockResolvedValue(
            new Response(new Uint8Array(pngBytes), { status: 200 }),
          ),
      );
      const { imgUrls } = await prisma.product.findUniqueOrThrow({
        where: { id: productId },
      });
      const replaced = await tool(
        tokens.access_token,
        'replace_product_image',
        {
          productId,
          imageKey: path.basename(imgUrls[1]),
          image: { download_url: FILE_URL, file_id: 'x' },
        },
      );
      expect(replaced.isError).toBeUndefined();
      const afterReplace = await prisma.product.findUniqueOrThrow({
        where: { id: productId },
      });
      expect(afterReplace.imgUrls[0]).toBe(imgUrls[0]);
      expect(afterReplace.imgUrls[1]).not.toBe(imgUrls[1]);
      expect(onDisk(imgUrls[1])).toEqual([false, false, false]);
      expect(replaced.content[0].text).toMatch(/deleted from the server/);

      // A soft-deleted product can be restored, so a file it lists is kept.
      // Its stored path names another directory: /media serves the copies by
      // file name alone, so the name is what counts.
      const shared = afterReplace.imgUrls[1];
      const sibling = await prisma.product.create({
        data: {
          slug: `mcp-sibling-${Date.now()}`,
          name: JSON.stringify({ ru: 'Sibling' }),
          categoryId,
          imgUrls: [`C:\\old\\images\\products\\${path.basename(shared)}`],
          deletedAt: new Date(),
        },
      });
      for (const stored of afterReplace.imgUrls.slice(1)) {
        // eslint-disable-next-line no-await-in-loop
        const removed = await tool(
          tokens.access_token,
          'remove_product_image',
          {
            productId,
            imageKey: path.basename(stored),
          },
        );
        expect(removed.isError).toBeUndefined();
        const kept = stored === shared;
        expect(onDisk(stored)).toEqual([kept, kept, kept]);
        expect(removed.content[0].text).toMatch(
          kept ? /another product still uses it/ : /deleted from the server/,
        );
      }
      await prisma.product.delete({ where: { id: sibling.id } });
      const last = await tool(tokens.access_token, 'remove_product_image', {
        productId,
        imageKey: path.basename(afterReplace.imgUrls[0]),
      });
      expect(last.isError).toBe(true);
      expect(
        (await prisma.product.findUniqueOrThrow({ where: { id: productId } }))
          .imgUrls,
      ).toHaveLength(1);
    });
  });

  describe('Claude and Gemini', () => {
    async function connectAs(app: AppClient) {
      const { verifier, challenge } = pkcePair();
      const approved = await authorize(superuser, challenge, {
        client_id: app.client_id,
        redirect_uri: app.redirect,
      });
      const redirectTo = new URL(approved.json.redirectTo as string);
      expect(redirectTo.origin + redirectTo.pathname).toBe(app.redirect);
      const traded = await call('@/pages/api/mcp/oauth/token.page', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: {
          grant_type: 'authorization_code',
          code: redirectTo.searchParams.get('code')!,
          code_verifier: verifier,
          redirect_uri: app.redirect,
          client_id: app.client_id,
          client_secret: app.client_secret,
        },
      });
      expect(traded.status).toBe(200);
      return traded.json as { access_token: string; refresh_token: string };
    }
    const refreshAs = (app: AppClient, refreshToken: string) =>
      call('@/pages/api/mcp/oauth/token.page', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: {
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          client_id: app.client_id,
          client_secret: app.client_secret,
        },
      });

    it('connects Claude without the tools that need a file from the chat', async () => {
      const live = await connectAs(claude);
      const listed = await rpc(live.access_token, 'tools/list');
      const names = (listed.json.result as { tools: { name: string }[] }).tools
        .map((t) => t.name)
        .sort();
      expect(names).toEqual([
        'get_category',
        'get_product',
        'get_product_images',
        'list_brands',
        'list_categories',
        'list_deleted_products',
        'list_dollar_rates',
        'list_products_without_images',
        'list_recent_changes',
        'remove_product_image',
        'reorder_product_images',
        'search_prices',
        'search_products',
      ]);
      const add = await rpc(live.access_token, 'tools/call', {
        name: 'add_product_image',
        arguments: {
          productId,
          image: { download_url: FILE_URL, file_id: 'sediment://x' },
        },
      });
      expect(add.json.error).toMatchObject({ code: -32602 });
      const images = await tool(live.access_token, 'get_product_images', {
        productId,
      });
      expect(images.isError).toBeUndefined();
      // Claude rotates refresh tokens like ChatGPT.
      const rotated = await refreshAs(claude, live.refresh_token);
      expect(rotated.json.refresh_token).not.toBe(live.refresh_token);
    });

    it("keeps Gemini's refresh token the same and renews only the access token", async () => {
      const live = await connectAs(gemini);
      const listed = await rpc(live.access_token, 'tools/list');
      expect(
        (listed.json.result as { tools: { name: string }[] }).tools.map(
          (t) => t.name,
        ),
      ).not.toContain('add_product_image');

      const grant = await prisma.mcpGrant.findUniqueOrThrow({
        where: { accessTokenHash: sha256(live.access_token) },
      });
      // As if the access token was issued 16 minutes ago and has run out.
      const ranOut = async () => {
        const current = await prisma.mcpGrant.findUniqueOrThrow({
          where: { id: grant.id },
        });
        const { tokenPairFor } = await import('@/lib/mcp/oauthTokens');
        const generation = Date.now() - 60_000;
        const fresh = { generation, ...tokenPairFor(grant.id, generation) };
        await prisma.mcpGrant.update({
          where: { id: grant.id },
          data: {
            accessIssuedAt: new Date(fresh.generation - 900_000),
            accessExpiresAt: new Date(fresh.generation),
            accessTokenHash: sha256(fresh.accessToken),
          },
        });
        return current;
      };

      await ranOut();
      const first = await refreshAs(gemini, live.refresh_token);
      expect(first.status).toBe(200);
      expect(first.json.refresh_token).toBe(live.refresh_token);
      expect(first.json.access_token).not.toBe(live.access_token);
      expect(
        (await rpc(first.json.access_token as string, 'ping')).status,
      ).toBe(200);
      // The same refresh again soon after gets the same access token.
      const again = await refreshAs(gemini, live.refresh_token);
      expect(again.json.access_token).toBe(first.json.access_token);
      expect(again.json.refresh_token).toBe(live.refresh_token);

      // Later, two refreshes racing get one new access token between them.
      await ranOut();
      const [a, b] = await Promise.all([
        refreshAs(gemini, live.refresh_token),
        refreshAs(gemini, live.refresh_token),
      ]);
      expect([a.status, b.status]).toEqual([200, 200]);
      expect(a.json.access_token).toBe(b.json.access_token);
      expect(a.json.refresh_token).toBe(live.refresh_token);
      expect((await rpc(a.json.access_token as string, 'ping')).status).toBe(
        200,
      );

      const after = await prisma.mcpGrant.findUniqueOrThrow({
        where: { id: grant.id },
      });
      expect(after.refreshTokenHash).toBe(grant.refreshTokenHash);
      expect(after.previousRefreshTokenHash).toBeNull();
      expect(after.refreshExpiresAt.getTime()).toBeGreaterThanOrEqual(
        grant.refreshExpiresAt.getTime(),
      );
    });

    it('answers a repeated Gemini code trade after a refresh with what it holds now', async () => {
      const { verifier, challenge } = pkcePair();
      const approved = await authorize(superuser, challenge, {
        client_id: gemini.client_id,
        redirect_uri: gemini.redirect,
      });
      const trade = () =>
        call('@/pages/api/mcp/oauth/token.page', {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: {
            grant_type: 'authorization_code',
            code: new URL(approved.json.redirectTo as string).searchParams.get(
              'code',
            )!,
            code_verifier: verifier,
            redirect_uri: gemini.redirect,
            client_id: gemini.client_id,
            client_secret: gemini.client_secret,
          },
        });
      const first = (await trade()).json as typeof tokens;
      // Its access token ran out and was renewed; the refresh token stays.
      const grant = await prisma.mcpGrant.findUniqueOrThrow({
        where: { accessTokenHash: sha256(first.access_token) },
      });
      const { tokenPairFor } = await import('@/lib/mcp/oauthTokens');
      const lapsed = Date.now() - 60_000;
      await prisma.mcpGrant.update({
        where: { id: grant.id },
        data: {
          accessIssuedAt: new Date(lapsed - 900_000),
          accessExpiresAt: new Date(lapsed),
          accessTokenHash: sha256(tokenPairFor(grant.id, lapsed).accessToken),
        },
      });
      const renewed = await refreshAs(gemini, first.refresh_token);
      expect(renewed.status).toBe(200);

      const again = await trade();
      expect(again.status).toBe(200);
      expect(again.json.refresh_token).toBe(first.refresh_token);
      expect(again.json.access_token).toBe(renewed.json.access_token);
      expect(
        (await rpc(again.json.access_token as string, 'ping')).status,
      ).toBe(200);
    });
  });

  describe('scopes and catalog tools', () => {
    const ALL_SCOPES = [
      'catalog.images',
      'catalog.products.create',
      'catalog.products.edit',
      'catalog.products.description',
      'catalog.products.category',
      'catalog.products.stock',
      'catalog.products.delete',
      'catalog.prices.create',
      'catalog.prices.edit',
      'catalog.prices.delete',
      'catalog.categories.create',
      'catalog.subcategories.create',
      'catalog.categories.rename',
      'catalog.categories.move',
      'catalog.categories.popular',
      'catalog.categories.images',
      'catalog.categories.delete',
      'catalog.brands.create',
      'catalog.brands.rename',
    ];
    const made = {
      products: [] as string[],
      prices: [] as string[],
      categories: [] as string[],
      rates: [] as number[],
      brands: [] as string[],
    };

    async function connectWith(granted: string, requested?: string) {
      const { verifier, challenge } = pkcePair();
      const approved = await authorize(superuser, challenge, {
        granted_scope: granted,
        ...(requested != null ? { scope: requested } : {}),
      });
      expect(approved.status).toBe(200);
      const code = new URL(approved.json.redirectTo as string).searchParams.get(
        'code',
      )!;
      const exchanged = await exchange(code, verifier);
      expect(exchanged.status).toBe(200);
      return exchanged.json as {
        access_token: string;
        refresh_token: string;
        scope: string;
      };
    }

    const data = <T>(reply: ToolReply) => {
      expect(reply.isError, JSON.stringify(reply.content)).toBeUndefined();
      return reply.structuredContent as unknown as T;
    };

    afterAll(async () => {
      await prisma.prices.deleteMany({ where: { id: { in: made.prices } } });
      await prisma.product.deleteMany({ where: { id: { in: made.products } } });
      await prisma.category.deleteMany({
        where: { id: { in: made.categories } },
      });
      await prisma.dollarRate.deleteMany({ where: { id: { in: made.rates } } });
      await prisma.brand.deleteMany({ where: { id: { in: made.brands } } });
    });

    it('publishes every scope and asks for all of them', async () => {
      const resource = await call(
        '@/pages/api/mcp/well-known/protected-resource.page',
        { method: 'GET' },
      );
      expect(resource.json.scopes_supported).toEqual(ALL_SCOPES);
      const challenged = await rpc(null, 'ping');
      expect(challenged.headers['www-authenticate']).toContain(
        `scope="${ALL_SCOPES.join(' ')}"`,
      );
    });

    it('grants exactly what the admin ticked, among what the client asked for', async () => {
      const { challenge } = pkcePair();
      // A bad selection goes back to the consent page, where the admin can
      // fix it, rather than ending the app's attempt.
      const none = await authorize(superuser, challenge, { granted_scope: '' });
      expect(none.status).toBe(400);
      expect(none.json.error).toBe('invalid_scope');

      const notAsked = await authorize(superuser, challenge, {
        scope: 'catalog.images',
        granted_scope: 'catalog.images catalog.prices.delete',
      });
      expect(notAsked.status).toBe(400);
      expect(notAsked.json.error).toBe('invalid_scope');

      // An approval with no selection at all came from a consent page loaded
      // before permissions could be ticked: back to the app, to start over.
      const stale = await authorize(superuser, challenge, {
        granted_scope: undefined,
      });
      expect(stale.status).toBe(200);
      expect(stale.json.redirectTo).toContain('error=invalid_scope');
      expect(stale.json.redirectTo).toContain('state=state-123');

      // An unknown scope is the app's mistake, so it goes back to the app.
      const unknown = await authorize(superuser, challenge, {
        scope: 'catalog.images admin.everything',
      });
      expect(unknown.json.redirectTo).toContain('error=invalid_scope');

      const live = await connectWith(
        'catalog.prices.delete catalog.images',
        'catalog.images catalog.prices.delete catalog.prices.edit',
      );
      // Stored and answered in the server's order.
      expect(live.scope).toBe('catalog.images catalog.prices.delete');
      const listed = await rpc(live.access_token, 'tools/list');
      const names = (
        listed.json.result as { tools: { name: string }[] }
      ).tools.map((t) => t.name);
      expect(names).toContain('delete_price');
      expect(names).not.toContain('update_price');

      const grants = await call('@/pages/api/mcp/grants.page', {
        method: 'GET',
        headers: { authorization: `Bearer ${superuser.accessToken}` },
      });
      const row = (grants.json.data as { id: string; scopes: string[] }[]).find(
        (grant) => grant.scopes.includes('catalog.prices.delete'),
      );
      expect(row?.scopes).toEqual(['catalog.images', 'catalog.prices.delete']);
    });

    it('refuses a change the grant does not allow, without making it', async () => {
      const before = await prisma.product.count();
      const result = await tool(tokens.access_token, 'create_product', {
        name: { en: 'Not allowed phone' },
        categoryId,
        brandId,
      });
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('catalog.products.create');
      expect(await prisma.product.count()).toBe(before);
    });

    it('lets the admin change what a connection may do, without reconnecting', async () => {
      const { verifier, challenge } = pkcePair();
      const approved = await authorize(admin, challenge, {
        granted_scope: 'catalog.images',
      });
      const code = new URL(approved.json.redirectTo as string).searchParams.get(
        'code',
      )!;
      const live = (await exchange(code, verifier)).json as {
        access_token: string;
      };
      const grantId = (
        await prisma.mcpGrant.findFirstOrThrow({
          where: { userId: admin.userId },
          orderBy: { createdAt: 'desc' },
        })
      ).id;
      const patch = (principal: StaffPrincipal, body: unknown, id = grantId) =>
        call('@/pages/api/mcp/grants.page', {
          method: 'PATCH',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${principal.accessToken}`,
          },
          query: { grantId: id },
          body,
        });

      const refusedBefore = await tool(live.access_token, 'list_brands', {});
      expect(refusedBefore.isError).toBeUndefined();
      const before = await tool(live.access_token, 'rename_category', {
        categoryId,
        name: { tr: 'x' },
      });
      expect(before.content[0].text).toContain('catalog.categories.rename');

      expect((await patch(admin, { scopes: [] })).status).toBe(400);
      expect((await patch(admin, { scopes: ['admin.all'] })).status).toBe(400);
      expect(
        (await patch(admin, { scopes: ['catalog.images'] }, 'not-a-grant'))
          .status,
      ).toBe(404);
      // The superuser's own connection is not the admin's to change.
      const superusers = await prisma.mcpGrant.findFirstOrThrow({
        where: { userId: superuser.userId, revokedAt: null },
      });
      expect(
        (
          await patch(
            admin,
            { scopes: ['catalog.prices.delete'] },
            superusers.id,
          )
        ).status,
      ).toBe(404);

      const changed = await patch(admin, {
        scopes: ['catalog.products.description', 'catalog.images'],
      });
      expect(changed.status).toBe(200);
      // Same token, new permissions: the next request sees them.
      const listed = await rpc(live.access_token, 'tools/list');
      const names = (
        listed.json.result as { tools: { name: string }[] }
      ).tools.map((t) => t.name);
      expect(names).toContain('update_product_description');
      expect(names).toContain('add_product_image');
      expect(names).not.toContain('rename_category');
      const grants = await call('@/pages/api/mcp/grants.page', {
        method: 'GET',
        headers: { authorization: `Bearer ${admin.accessToken}` },
      });
      expect(
        (grants.json.data as { id: string; scopes: string[] }[]).find(
          (grant) => grant.id === grantId,
        )?.scopes,
      ).toEqual(['catalog.images', 'catalog.products.description']);

      // A superuser can change anyone's.
      expect(
        (await patch(superuser, { scopes: ['catalog.images'] })).status,
      ).toBe(200);
    });

    it('lists the products without images, which the shop hides', async () => {
      const live = await connectWith('catalog.images');
      const imageless = await prisma.product.create({
        data: {
          slug: `mcp-imageless-${Date.now()}`,
          name: JSON.stringify({ en: 'Imageless Zorbaphone' }),
          categoryId,
          brandId,
          imgUrls: [],
        },
      });
      made.products.push(imageless.id);
      const listed = data<{
        total: number;
        results: { productId: string; name: string; pageUrl: string }[];
      }>(await tool(live.access_token, 'list_products_without_images', {}));
      expect(listed.total).toBeGreaterThanOrEqual(1);
      expect(listed.results[0]).toMatchObject({
        productId: imageless.id,
        name: 'Imageless Zorbaphone',
      });
      expect(listed.results.map((r) => r.productId)).not.toContain(productId);
    });

    it('creates and edits products, prices and categories through the admin code paths', async () => {
      const live = await connectWith(ALL_SCOPES.join(' '));
      const rate = await prisma.dollarRate.create({
        data: { name: `MCP test ${Date.now()}`, rate: 20, currency: 'TMT' },
      });
      made.rates.push(rate.id);

      const sub = data<{ categoryId: string; path: string; parentId: string }>(
        await tool(live.access_token, 'add_subcategory', {
          parentCategoryId: categoryId,
          name: { en: `MCP Sub ${Date.now()}`, ru: 'Подкатегория' },
        }),
      );
      made.categories.push(sub.categoryId);
      expect(sub.parentId).toBe(categoryId);
      expect(sub.path).toContain(' > ');
      const top = data<{ categoryId: string; parentId: string | null }>(
        await tool(live.access_token, 'create_category', {
          name: { en: `MCP Top ${Date.now()}` },
        }),
      );
      made.categories.push(top.categoryId);
      expect(top.parentId).toBeNull();
      const categories = data<{ categories: { categoryId: string }[] }>(
        await tool(live.access_token, 'list_categories', {}),
      );
      expect(categories.categories.map((c) => c.categoryId)).toEqual(
        expect.arrayContaining([sub.categoryId, top.categoryId]),
      );
      const { slug: topSlug } = await prisma.category.findUniqueOrThrow({
        where: { id: top.categoryId },
      });
      const renamedTop = data<{ name: Record<string, string> }>(
        await tool(live.access_token, 'rename_category', {
          categoryId: top.categoryId,
          name: { ru: 'Верхняя', tk: 'Ýokarky' },
        }),
      );
      expect(renamedTop.name).toMatchObject({ ru: 'Верхняя', tk: 'Ýokarky' });
      expect(renamedTop.name.en).toMatch(/^MCP Top /);
      expect(
        (
          await prisma.category.findUniqueOrThrow({
            where: { id: top.categoryId },
          })
        ).slug,
      ).toBe(topSlug);
      const noEnglishCategory = await tool(
        live.access_token,
        'rename_category',
        {
          categoryId: top.categoryId,
          name: { en: '' },
        },
      );
      expect(noEnglishCategory.isError).toBe(true);
      const sameName = await tool(live.access_token, 'rename_category', {
        categoryId: top.categoryId,
        name: { ru: 'Верхняя' },
      });
      expect(sameName.isError).toBeUndefined();
      expect(sameName.content[0].text).toMatch(/^Nothing to change/);
      const noLanguage = await tool(live.access_token, 'rename_category', {
        categoryId: top.categoryId,
        name: {},
      });
      expect(noLanguage.isError).toBe(true);

      const price = data<{ priceId: string; priceTmt: string }>(
        await tool(live.access_token, 'create_price', {
          name: 'MCP Zorbaphone 128GB',
          priceUsd: 100,
          dollarRateId: rate.id,
        }),
      );
      made.prices.push(price.priceId);
      expect(Number(price.priceTmt)).toBe(2000);

      const name = `MCP Zorbaphone ${Date.now()}`;
      const created = data<{
        productId: string;
        basePriceId: string;
        imageCount: number;
        name: Record<string, string>;
      }>(
        await tool(live.access_token, 'create_product', {
          name: { en: name, ru: 'Зорбафон' },
          categoryId,
          brandId,
          description: { en: 'A phone.' },
          basePriceId: price.priceId,
        }),
      );
      made.products.push(created.productId);
      expect(created).toMatchObject({
        basePriceId: price.priceId,
        imageCount: 0,
        name: { en: name, ru: 'Зорбафон' },
      });
      // The admin code path claimed the price for the new product.
      expect(
        (await prisma.prices.findUnique({ where: { id: price.priceId } }))
          ?.productId,
      ).toBe(created.productId);
      const duplicate = await tool(live.access_token, 'create_product', {
        name: { en: name },
        categoryId,
        brandId,
      });
      expect(duplicate.isError).toBe(true);
      expect(duplicate.content[0].text).toContain('page address');

      const { slug } = await prisma.product.findUniqueOrThrow({
        where: { id: created.productId },
      });
      const renamed = data<{ name: Record<string, string> }>(
        await tool(live.access_token, 'update_product', {
          productId: created.productId,
          name: { ru: '', tk: 'Zorbafon' },
        }),
      );
      expect(renamed.name).toEqual({ en: name, tk: 'Zorbafon' });
      const noEnglish = await tool(live.access_token, 'update_product', {
        productId: created.productId,
        name: { en: '' },
      });
      expect(noEnglish.isError).toBe(true);
      const emptyName = await tool(live.access_token, 'update_product', {
        productId: created.productId,
        name: {},
      });
      expect(emptyName.isError).toBe(true);
      const sameProductName = await tool(live.access_token, 'update_product', {
        productId: created.productId,
        name: { tk: 'Zorbafon' },
        brandId,
      });
      expect(sameProductName.isError).toBeUndefined();
      expect(sameProductName.content[0].text).toMatch(/^Nothing to change/);
      const described = data<{ description: Record<string, string> }>(
        await tool(live.access_token, 'update_product_description', {
          productId: created.productId,
          description: { ru: 'Телефон.' },
        }),
      );
      expect(described.description).toEqual({
        en: 'A phone.',
        ru: 'Телефон.',
      });
      const moved = data<{ categoryId: string }>(
        await tool(live.access_token, 'change_product_category', {
          productId: created.productId,
          categoryId: sub.categoryId,
        }),
      );
      expect(moved.categoryId).toBe(sub.categoryId);
      const after = await prisma.product.findUniqueOrThrow({
        where: { id: created.productId },
      });
      expect(after.slug).toBe(slug);

      const repriced = data<{ priceUsd: string; priceTmt: string }>(
        await tool(live.access_token, 'update_price', {
          priceId: price.priceId,
          priceUsd: 150,
        }),
      );
      expect(repriced).toMatchObject({ priceUsd: '150', priceTmt: '3000' });

      // A shown price pinned by hand follows a new dollar amount, and the AI
      // is told; shownPriceTmt pins one again.
      await prisma.prices.update({
        where: { id: price.priceId },
        data: { displayPriceTmt: '2999' },
      });
      const unpinned = await tool(live.access_token, 'update_price', {
        priceId: price.priceId,
        priceUsd: 160,
      });
      expect(unpinned.content[0].text).toContain('set by hand to 2999');
      expect(unpinned.structuredContent).toMatchObject({
        shownPriceTmt: '3200',
      });
      const pinned = data<{ shownPriceTmt: string }>(
        await tool(live.access_token, 'update_price', {
          priceId: price.priceId,
          priceUsd: 160,
          shownPriceTmt: 3199,
        }),
      );
      expect(pinned.shownPriceTmt).toBe('3199');

      // A new price under the running sale must say what happens to it.
      data(
        await tool(live.access_token, 'update_price', {
          priceId: price.priceId,
          salePriceTmt: 2500,
        }),
      );
      const underSale = await tool(live.access_token, 'update_price', {
        priceId: price.priceId,
        priceUsd: 100,
      });
      expect(underSale.isError).toBe(true);
      expect(underSale.content[0].text).toContain('salePriceTmt');
      expect(
        (
          await prisma.prices.findUniqueOrThrow({
            where: { id: price.priceId },
          })
        ).price,
      ).toBe('160');
      const saleEnded = data<{ priceUsd: string; salePriceTmt: string | null }>(
        await tool(live.access_token, 'update_price', {
          priceId: price.priceId,
          priceUsd: 150,
          salePriceTmt: null,
        }),
      );
      expect(saleEnded).toMatchObject({ priceUsd: '150', salePriceTmt: null });

      // Amounts are kept to cents, in plain decimal text.
      const cents = data<{ priceId: string; priceUsd: string }>(
        await tool(live.access_token, 'create_price', {
          name: 'MCP rounding check',
          priceUsd: 0.1 + 0.2,
          dollarRateId: rate.id,
        }),
      );
      made.prices.push(cents.priceId);
      expect(cents.priceUsd).toBe('0.3');
      expect(
        (
          await tool(live.access_token, 'create_price', {
            name: 'MCP too small',
            priceUsd: 0.0000001,
          })
        ).isError,
      ).toBe(true);
      const badSale = await tool(live.access_token, 'update_price', {
        priceId: price.priceId,
        salePriceTmt: 999_999,
      });
      expect(badSale.isError).toBe(true);
      expect(badSale.content[0].text).toContain('salePriceTmt');

      const details = data<{
        basePrice: { priceId: string };
        prices: { priceId: string }[];
      }>(
        await tool(live.access_token, 'get_product', {
          productId: created.productId,
        }),
      );
      expect(details.basePrice.priceId).toBe(price.priceId);
      expect(details.prices.map((p) => p.priceId)).toEqual([price.priceId]);
      const found = data<{ results: { priceId: string }[] }>(
        await tool(live.access_token, 'search_prices', {
          productId: created.productId,
        }),
      );
      expect(found.results.map((p) => p.priceId)).toEqual([price.priceId]);

      const deleted = data<{ products: { productId: string }[] }>(
        await tool(live.access_token, 'delete_price', {
          priceId: price.priceId,
        }),
      );
      expect(deleted.products.map((p) => p.productId)).toEqual([
        created.productId,
      ]);
      expect(
        await prisma.prices.findUnique({ where: { id: price.priceId } }),
      ).toBeNull();
      // Deleting it again finds it gone, which is what was asked for.
      const again = await tool(live.access_token, 'delete_price', {
        priceId: price.priceId,
      });
      expect(again.isError).toBeUndefined();
      expect(again.structuredContent).toMatchObject({ deleted: false });

      // Activity is written in the background, after each answer.
      await vi.waitFor(async () => {
        const logged = await prisma.adminActivity.findMany({
          where: {
            entityId: {
              in: [
                created.productId,
                price.priceId,
                sub.categoryId,
                top.categoryId,
              ],
            },
          },
        });
        // Two categories, a price created, edited and deleted, a product
        // created and edited four times.
        expect(logged.length).toBeGreaterThanOrEqual(9);
        logged.forEach((entry) => {
          expect(entry.meta).toMatchObject({ via: 'mcp' });
        });
      });
    });

    it('manages categories: order, parent, popular, image, and a confirmed delete', async () => {
      const live = await connectWith(ALL_SCOPES.join(' '));
      const stamp = Date.now();
      const newCategory = async (name: string, parent?: string) => {
        const created = data<{ categoryId: string }>(
          parent != null
            ? await tool(live.access_token, 'add_subcategory', {
                parentCategoryId: parent,
                name: { en: `${name} ${stamp}` },
              })
            : await tool(live.access_token, 'create_category', {
                name: { en: `${name} ${stamp}` },
              }),
        );
        made.categories.push(created.categoryId);
        return created.categoryId;
      };
      const parent = await newCategory('MCP Parent');
      const a = await newCategory('MCP A', parent);
      const b = await newCategory('MCP B', parent);
      const g = await newCategory('MCP G', a);

      const read = data<{
        subcategories: { categoryId: string }[];
        productCount: number;
      }>(await tool(live.access_token, 'get_category', { categoryId: parent }));
      expect(read.subcategories.map((c) => c.categoryId)).toEqual([a, b]);
      expect(read.productCount).toBe(0);

      const reordered = data<{ categories: { categoryId: string }[] }>(
        await tool(live.access_token, 'reorder_categories', {
          parentCategoryId: parent,
          categoryIds: [b, a],
        }),
      );
      expect(reordered.categories.map((c) => c.categoryId)).toEqual([b, a]);
      const partial = await tool(live.access_token, 'reorder_categories', {
        parentCategoryId: parent,
        categoryIds: [a],
      });
      expect(partial.isError).toBe(true);
      expect(partial.content[0].text).toContain('exactly once');

      const moved = data<{ parentId: string }>(
        await tool(live.access_token, 'move_category', {
          categoryId: g,
          parentCategoryId: b,
        }),
      );
      expect(moved.parentId).toBe(b);
      const cycle = await tool(live.access_token, 'move_category', {
        categoryId: b,
        parentCategoryId: g,
      });
      expect(cycle.isError).toBe(true);
      expect(cycle.content[0].text).toContain('inside itself');
      const toTop = data<{ parentId: string | null }>(
        await tool(live.access_token, 'move_category', {
          categoryId: g,
          parentCategoryId: null,
        }),
      );
      expect(toTop.parentId).toBeNull();
      await tool(live.access_token, 'move_category', {
        categoryId: g,
        parentCategoryId: a,
      });

      const popular = data<{ popular: boolean }>(
        await tool(live.access_token, 'set_category_popular', {
          categoryId: b,
          popular: true,
        }),
      );
      expect(popular.popular).toBe(true);
      const again = await tool(live.access_token, 'set_category_popular', {
        categoryId: b,
        popular: true,
      });
      expect(again.content[0].text).toMatch(/^Nothing to change/);

      // The image: set, replaced (the old file goes), read back, removed.
      vi.stubGlobal(
        'fetch',
        vi
          .fn()
          .mockImplementation(
            async () => new Response(new Uint8Array(pngBytes), { status: 200 }),
          ),
      );
      const image = { download_url: FILE_URL, file_id: 'sediment://file_c' };
      const set = await tool(live.access_token, 'set_category_image', {
        categoryId: a,
        image,
      });
      expect(set.isError, JSON.stringify(set.content)).toBeUndefined();
      const first = (
        await prisma.category.findUniqueOrThrow({ where: { id: a } })
      ).imgUrl!;
      expect(first.endsWith('.webp')).toBe(true);
      expect(path.dirname(first)).toBe(path.join(root, 'categories'));
      expect(fs.existsSync(first)).toBe(true);
      await tool(live.access_token, 'set_category_image', {
        categoryId: a,
        image,
      });
      const second = (
        await prisma.category.findUniqueOrThrow({ where: { id: a } })
      ).imgUrl!;
      expect(second).not.toBe(first);
      expect(fs.existsSync(first)).toBe(false);
      const withImage = await tool(live.access_token, 'get_category', {
        categoryId: a,
      });
      expect(withImage.content.some((item) => item.type === 'image')).toBe(
        true,
      );
      const notAnImage = vi
        .fn()
        .mockResolvedValue(
          new Response(new Uint8Array(Buffer.from('nope')), { status: 200 }),
        );
      vi.stubGlobal('fetch', notAnImage);
      const bad = await tool(live.access_token, 'set_category_image', {
        categoryId: a,
        image,
      });
      expect(bad.isError).toBe(true);
      expect(
        (await prisma.category.findUniqueOrThrow({ where: { id: a } })).imgUrl,
      ).toBe(second);
      const removed = data<{ imageUrl: string | null }>(
        await tool(live.access_token, 'remove_category_image', {
          categoryId: a,
        }),
      );
      expect(removed.imageUrl).toBeNull();
      expect(fs.existsSync(second)).toBe(false);

      // Deleting takes a preview, then the code from it.
      const product = await prisma.product.create({
        data: {
          slug: `mcp-del-${stamp}`,
          name: JSON.stringify({ en: `MCP Doomed ${stamp}` }),
          categoryId: g,
          brandId,
        },
      });
      made.products.push(product.id);
      const preview = data<{
        subcategoryCount: number;
        productCount: number;
        confirmCode: string;
      }>(
        await tool(live.access_token, 'delete_category', {
          categoryId: parent,
        }),
      );
      expect(preview).toMatchObject({ subcategoryCount: 3, productCount: 1 });
      expect(
        (await prisma.category.findUniqueOrThrow({ where: { id: parent } }))
          .deletedAt,
      ).toBeNull();
      const wrong = await tool(live.access_token, 'delete_category', {
        categoryId: parent,
        confirmCode: 'not-the-code',
      });
      expect(wrong.isError).toBe(true);
      const late = await prisma.product.create({
        data: {
          slug: `mcp-late-${stamp}`,
          name: JSON.stringify({ en: `MCP Late ${stamp}` }),
          categoryId: b,
          brandId,
        },
      });
      made.products.push(late.id);
      const stale = await tool(live.access_token, 'delete_category', {
        categoryId: parent,
        confirmCode: preview.confirmCode,
      });
      expect(stale.isError).toBe(true);
      expect(stale.structuredContent).toMatchObject({ productCount: 2 });
      expect(
        (await prisma.category.findUniqueOrThrow({ where: { id: parent } }))
          .deletedAt,
      ).toBeNull();
      const fresh = (stale.structuredContent as { confirmCode: string })
        .confirmCode;
      const deleted = data<{ categories: number; products: number }>(
        await tool(live.access_token, 'delete_category', {
          categoryId: parent,
          confirmCode: fresh,
        }),
      );
      expect(deleted).toMatchObject({ categories: 4, products: 2 });
      const gone = await prisma.category.findMany({
        where: { id: { in: [parent, a, b, g] } },
      });
      gone.forEach((row) => expect(row.deletedAt).not.toBeNull());
      expect(
        (await prisma.product.findUniqueOrThrow({ where: { id: product.id } }))
          .deletedAt,
      ).not.toBeNull();
      await vi.waitFor(async () => {
        const row = await prisma.adminActivity.findFirst({
          where: { entityId: parent, action: 'DELETE' },
        });
        expect(row?.meta).toMatchObject({ via: 'mcp', products: 2 });
      });
    });

    it('sets stock, moves, deletes and restores products, and manages brands', async () => {
      const live = await connectWith(ALL_SCOPES.join(' '));
      const stamp = Date.now();
      const brand = data<{ brandId: string; name: string }>(
        await tool(live.access_token, 'create_brand', {
          name: `MCP Brand ${stamp}`,
        }),
      );
      made.brands.push(brand.brandId);
      const duplicate = await tool(live.access_token, 'create_brand', {
        name: `MCP Brand ${stamp}`,
      });
      expect(duplicate.isError).toBe(true);
      const renamed = data<{ name: string }>(
        await tool(live.access_token, 'rename_brand', {
          brandId: brand.brandId,
          name: `MCP Brand Renamed ${stamp}`,
        }),
      );
      expect(renamed.name).toBe(`MCP Brand Renamed ${stamp}`);

      const target = data<{ categoryId: string }>(
        await tool(live.access_token, 'add_subcategory', {
          parentCategoryId: categoryId,
          name: { en: `MCP Target ${stamp}` },
        }),
      );
      made.categories.push(target.categoryId);
      const products = await Promise.all(
        [1, 2].map((n) =>
          prisma.product.create({
            data: {
              slug: `mcp-stock-${n}-${stamp}`,
              name: JSON.stringify({ en: `MCP Stock ${n} ${stamp}` }),
              categoryId,
              brandId: brand.brandId,
            },
          }),
        ),
      );
      made.products.push(...products.map((p) => p.id));
      const [one, two] = products;

      const out = data<{ outOfStock: boolean }>(
        await tool(live.access_token, 'set_product_stock', {
          productId: one.id,
          inStock: false,
        }),
      );
      expect(out.outOfStock).toBe(true);
      const outAgain = await tool(live.access_token, 'set_product_stock', {
        productId: one.id,
        inStock: false,
      });
      expect(outAgain.content[0].text).toMatch(/^Nothing to change/);
      await tool(live.access_token, 'set_product_stock', {
        productId: one.id,
        inStock: true,
      });
      expect(
        (await prisma.product.findUniqueOrThrow({ where: { id: one.id } }))
          .outOfStockAt,
      ).toBeNull();

      const missing = crypto.randomUUID();
      const bulk = data<{ results: { productId: string; result: string }[] }>(
        await tool(live.access_token, 'move_products_to_category', {
          productIds: [one.id, two.id, missing],
          categoryId: target.categoryId,
        }),
      );
      expect(
        Object.fromEntries(bulk.results.map((r) => [r.productId, r.result])),
      ).toEqual({
        [one.id]: 'moved',
        [two.id]: 'moved',
        [missing]: 'not found',
      });

      const ask = data<{ confirmCode: string }>(
        await tool(live.access_token, 'delete_product', { productId: one.id }),
      );
      expect(
        (await prisma.product.findUniqueOrThrow({ where: { id: one.id } }))
          .deletedAt,
      ).toBeNull();
      await tool(live.access_token, 'delete_product', {
        productId: one.id,
        confirmCode: ask.confirmCode,
      });
      expect(
        (await prisma.product.findUniqueOrThrow({ where: { id: one.id } }))
          .deletedAt,
      ).not.toBeNull();
      const listed = data<{ results: { productId: string }[] }>(
        await tool(live.access_token, 'list_deleted_products', {
          query: `MCP Stock 1 ${stamp}`,
        }),
      );
      expect(listed.results.map((r) => r.productId)).toContain(one.id);
      const restored = data<{ productId: string; categoryId: string }>(
        await tool(live.access_token, 'restore_product', { productId: one.id }),
      );
      expect(restored).toMatchObject({
        productId: one.id,
        categoryId: target.categoryId,
      });
      const twice = await tool(live.access_token, 'restore_product', {
        productId: one.id,
      });
      expect(twice.isError).toBe(true);

      const changes = data<{
        changes: { throughAi: boolean; entity: string }[];
      }>(
        await tool(live.access_token, 'list_recent_changes', {
          entity: 'BRAND',
        }),
      );
      expect(changes.changes.length).toBeGreaterThan(0);
      changes.changes.forEach((change) => {
        expect(change).toMatchObject({ throughAi: true, entity: 'BRAND' });
      });

      // Order entries can hold a customer's cancellation reason: never shown.
      const order = await prisma.adminActivity.create({
        data: {
          userName: 'MCP test',
          entity: 'ORDER',
          action: 'UPDATE',
          meta: { via: 'mcp', kind: 'CANCEL', reason: 'private' },
        },
      });
      const declined = await prisma.adminActivity.create({
        data: {
          userName: 'MCP test',
          entity: 'PRICE',
          action: 'DECLINE',
          meta: { name: 'Never changed' },
        },
      });
      try {
        const anyone = data<{
          changes: { entity: string; action: string }[];
        }>(
          await tool(live.access_token, 'list_recent_changes', {
            madeBy: 'anyone',
            limit: 50,
          }),
        );
        expect(anyone.changes.some((c) => c.entity === 'ORDER')).toBe(false);
        // A declined suggestion is not a change.
        expect(anyone.changes.some((c) => c.action === 'DECLINE')).toBe(false);
        const asked = await tool(live.access_token, 'list_recent_changes', {
          entity: 'ORDER',
        });
        expect(asked.isError).toBe(true);
      } finally {
        await prisma.adminActivity.deleteMany({
          where: { id: { in: [order.id, declined.id] } },
        });
      }
    });
  });

  describe('token lifecycle', () => {
    async function refresh(refreshToken: string): Promise<Reply> {
      return call('@/pages/api/mcp/oauth/token.page', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: {
          grant_type: 'refresh_token',
          refresh_token: refreshToken,
          client_id: clientId,
          client_secret: clientSecret,
        },
      });
    }

    it('rotates on refresh and ends the grant when an old token comes back', async () => {
      const first = await connect(superuser);
      const rotated = await refresh(first.refresh_token);
      expect(rotated.status).toBe(200);
      const second = rotated.json as typeof first;
      // The replaced access token still works for a while, for calls
      // already on their way with it.
      expect((await rpc(first.access_token, 'ping')).status).toBe(200);
      expect((await rpc(second.access_token, 'ping')).status).toBe(200);

      const grant = await prisma.mcpGrant.findFirstOrThrow({
        where: { userId: superuser.userId, revokedAt: null },
        orderBy: { createdAt: 'desc' },
      });
      expect(grant.previousRefreshTokenHash).not.toBeNull();

      // The old token again soon after (a retry after a lost answer, or a
      // second call that raced the first) gets the same pair, so whichever
      // answer the client keeps works. Nothing is written.
      const retried = await refresh(first.refresh_token);
      expect(retried.status).toBe(200);
      expect(retried.json.access_token).toBe(second.access_token);
      expect(retried.json.refresh_token).toBe(second.refresh_token);
      expect(retried.json.expires_in).toBeLessThanOrEqual(900);
      expect((await rpc(second.access_token, 'ping')).status).toBe(200);
      const afterRetry = await prisma.mcpGrant.findUniqueOrThrow({
        where: { id: grant.id },
      });
      expect(afterRetry.accessExpiresAt).toEqual(grant.accessExpiresAt);

      // Long after the rotation it means the token leaked. Six minutes ago:
      // the access token is still in date, so only the revocation stops it.
      // The replaced one has run out by then.
      await prisma.mcpGrant.update({
        where: { id: grant.id },
        data: {
          accessIssuedAt: new Date(Date.now() - 360_000),
          previousAccessExpiresAt: new Date(Date.now() - 60_000),
        },
      });
      expect((await rpc(first.access_token, 'ping')).status).toBe(401);
      expect((await rpc(second.access_token, 'ping')).status).toBe(200);
      expect((await refresh(first.refresh_token)).json.error).toBe(
        'invalid_grant',
      );
      expect((await rpc(second.access_token, 'ping')).status).toBe(401);
      expect((await refresh(second.refresh_token)).json.error).toBe(
        'invalid_grant',
      );
    });

    it('answers a late retry of a lost refresh until its pair is used', async () => {
      const first = await connect(superuser);
      const rotated = (await refresh(first.refresh_token)).json as typeof first;
      const grant = await prisma.mcpGrant.findFirstOrThrow({
        where: { accessTokenHash: sha256(rotated.access_token) },
      });
      // The answer was lost and the client retries on its next tool call,
      // long after the rotation. Its new pair was never used, so this is the
      // retry, not a leak.
      await prisma.mcpGrant.update({
        where: { id: grant.id },
        data: { accessIssuedAt: new Date(Date.now() - 20 * 60_000) },
      });
      const retried = await refresh(first.refresh_token);
      expect(retried.status).toBe(200);
      expect(retried.json.refresh_token).toBe(rotated.refresh_token);
      // Once the new pair is in use, the old token coming back is a leak.
      expect((await rpc(rotated.access_token, 'ping')).status).toBe(200);
      expect((await refresh(first.refresh_token)).json.error).toBe(
        'invalid_grant',
      );
      expect((await rpc(rotated.access_token, 'ping')).status).toBe(401);
    });

    it('answers two refreshes racing with the same pair', async () => {
      const live = await connect(superuser);
      const [a, b] = await Promise.all([
        refresh(live.refresh_token),
        refresh(live.refresh_token),
      ]);
      expect([a.status, b.status]).toEqual([200, 200]);
      expect(a.json.access_token).toBe(b.json.access_token);
      expect(a.json.refresh_token).toBe(b.json.refresh_token);
      expect((await rpc(a.json.access_token as string, 'ping')).status).toBe(
        200,
      );
      expect((await refresh(a.json.refresh_token as string)).status).toBe(200);
    });

    it('ends the grant when a token older than the previous one comes back', async () => {
      const first = await connect(superuser);
      const second = (await refresh(first.refresh_token)).json as typeof first;
      const third = (await refresh(second.refresh_token)).json as typeof first;
      expect((await rpc(third.access_token, 'ping')).status).toBe(200);
      expect((await refresh(first.refresh_token)).json.error).toBe(
        'invalid_grant',
      );
      expect((await rpc(third.access_token, 'ping')).status).toBe(401);
    });

    it('refuses a refresh token it did not make, without ending anything', async () => {
      const live = await connect(superuser);
      const [grantId] = live.refresh_token.slice('xmcp_rt_'.length).split('.');
      const forged = `xmcp_rt_${grantId}.1800000000000.${'b'.repeat(43)}`;
      expect((await refresh(forged)).json.error).toBe('invalid_grant');
      expect((await rpc(live.access_token, 'ping')).status).toBe(200);
      // Its own token with a leading zero: the same number, so the MAC
      // passes, but not the token issued. Refused, and it ends nothing.
      const [, generation, mac] = live.refresh_token
        .slice('xmcp_rt_'.length)
        .split('.');
      const padded = `xmcp_rt_${grantId}.0${generation}.${mac}`;
      expect((await refresh(padded)).json.error).toBe('invalid_grant');
      expect((await rpc(live.access_token, 'ping')).status).toBe(200);
      expect((await refresh(live.refresh_token)).status).toBe(200);
    });

    it('keeps a superuser made admin, and cuts off one who leaves staff', async () => {
      const live = await connect(superuser);
      expect((await rpc(live.access_token, 'ping')).status).toBe(200);
      try {
        await prisma.user.update({
          where: { id: superuser.userId },
          data: { grade: UserRole.ADMIN },
        });
        expect((await rpc(live.access_token, 'ping')).status).toBe(200);
        const rotated = await refresh(live.refresh_token);
        expect(rotated.status).toBe(200);
        const current = rotated.json as typeof live;
        await prisma.user.update({
          where: { id: superuser.userId },
          data: { grade: UserRole.FREE },
        });
        expect((await rpc(current.access_token, 'ping')).status).toBe(401);
        expect((await refresh(current.refresh_token)).status).not.toBe(200);
      } finally {
        await prisma.user.update({
          where: { id: superuser.userId },
          data: { grade: UserRole.SUPERUSER },
        });
      }
    });

    it("cuts off an Admin's connection once they are made a Helper", async () => {
      const live = await connect(admin);
      const setGrade = (grade: UserRole) =>
        prisma.user.update({ where: { id: admin.userId }, data: { grade } });
      const grants = (method: RequestMethod, query?: Record<string, string>) =>
        call('@/pages/api/mcp/grants.page', {
          method,
          query,
          headers: { authorization: `Bearer ${admin.accessToken}` },
        });
      try {
        await setGrade(UserRole.HELPER);
        expect((await rpc(live.access_token, 'ping')).status).toBe(401);
        expect((await rpc(live.access_token, 'tools/list')).status).toBe(401);
        expect((await refresh(live.refresh_token)).status).not.toBe(200);
        expect((await grants('GET')).status).toBe(401);
        const revoke = await grants('DELETE', { all: 'true' });
        expect(revoke.status).toBe(403);
        expect(revoke.json.code).toBe('HELPER_NEEDS_APPROVAL');
      } finally {
        await setGrade(UserRole.ADMIN);
      }
      // Nothing was ended: an Admin again, the connection works as before.
      expect((await rpc(live.access_token, 'ping')).status).toBe(200);
    });

    it('lets an admin list and revoke only their own grants', async () => {
      const theirs = await connect(superuser);
      const own = await connect(admin);
      const grantOf = async (tokenPair: { access_token: string }) =>
        (
          await prisma.mcpGrant.findUniqueOrThrow({
            where: { accessTokenHash: sha256(tokenPair.access_token) },
          })
        ).id;
      const asAdmin = (request: Parameters<typeof call>[1]) =>
        call('@/pages/api/mcp/grants.page', {
          ...request,
          headers: { authorization: `Bearer ${admin.accessToken}` },
        });

      const asCustomer = await call('@/pages/api/mcp/grants.page', {
        method: 'GET',
        headers: { authorization: `Bearer ${customer.accessToken}` },
      });
      expect(asCustomer.status).toBe(401);

      const listed = await asAdmin({ method: 'GET' });
      expect(listed.status).toBe(200);
      const grants = listed.json.data as { id: string; userId: string }[];
      expect(grants.map((grant) => grant.id)).toContain(await grantOf(own));
      expect(grants.every((grant) => grant.userId === admin.userId)).toBe(true);

      // Someone else's grant id is as good as unknown.
      const notTheirs = await asAdmin({
        method: 'DELETE',
        query: { grantId: await grantOf(theirs) },
      });
      expect(notTheirs.status).toBe(404);
      expect((await rpc(theirs.access_token, 'ping')).status).toBe(200);

      const revokeAll = await asAdmin({
        method: 'DELETE',
        query: { all: 'true' },
      });
      expect(revokeAll.status).toBe(200);
      expect((await rpc(own.access_token, 'ping')).status).toBe(401);
      expect((await rpc(theirs.access_token, 'ping')).status).toBe(200);
    });

    it('lets a superuser list and revoke every grant', async () => {
      const live = await connect(superuser);
      const adminLive = await connect(admin);
      // A connection whose refresh token lapsed can't go on, so isn't listed.
      const lapsed = await connect(superuser);
      const lapsedGrant = await prisma.mcpGrant.update({
        where: {
          accessTokenHash: crypto
            .createHash('sha256')
            .update(lapsed.access_token)
            .digest('hex'),
        },
        data: { refreshExpiresAt: new Date(Date.now() - 1000) },
      });
      const listed = await call('@/pages/api/mcp/grants.page', {
        method: 'GET',
        headers: { authorization: `Bearer ${superuser.accessToken}` },
      });
      const grants = listed.json.data as {
        id: string;
        userId: string;
        clientName: string;
        active: boolean;
      }[];
      expect(grants.length).toBeGreaterThan(0);
      expect(grants.map((grant) => grant.id)).not.toContain(lapsedGrant.id);
      expect(grants.map((grant) => grant.userId)).toEqual(
        expect.arrayContaining([superuser.userId, admin.userId]),
      );
      expect(grants[0].clientName).toBe('ChatGPT');
      expect(grants[0].active).toBe(true);
      const revokeAll = await call('@/pages/api/mcp/grants.page', {
        method: 'DELETE',
        headers: { authorization: `Bearer ${superuser.accessToken}` },
        query: { all: 'true' },
      });
      expect(revokeAll.status).toBe(200);
      expect((await rpc(live.access_token, 'ping')).status).toBe(401);
      expect((await rpc(adminLive.access_token, 'ping')).status).toBe(401);
    });

    it('cuts off a client taken out of MCP_CLIENTS', async () => {
      const live = await connect(superuser);
      expect((await rpc(live.access_token, 'ping')).status).toBe(200);
      vi.stubEnv(
        'MCP_CLIENTS',
        JSON.stringify(
          (JSON.parse(clientsEnv) as { id: string }[]).filter(
            (client) => client.id !== clientId,
          ),
        ),
      );
      try {
        expect((await rpc(live.access_token, 'ping')).status).toBe(401);
        expect((await refresh(live.refresh_token)).status).toBe(401);
        // Still listed, as not working, so it can be revoked: putting the
        // client back would revive it.
        const listed = await call('@/pages/api/mcp/grants.page', {
          method: 'GET',
          headers: { authorization: `Bearer ${superuser.accessToken}` },
        });
        const grant = await prisma.mcpGrant.findUniqueOrThrow({
          where: { accessTokenHash: sha256(live.access_token) },
        });
        const entry = (
          listed.json.data as {
            id: string;
            active: boolean;
            inactiveReason: string | null;
          }[]
        ).find((listedGrant) => listedGrant.id === grant.id);
        expect(entry).toMatchObject({
          active: false,
          inactiveReason: 'client_removed',
        });
      } finally {
        vi.stubEnv('MCP_CLIENTS', clientsEnv);
      }
    });

    it('goes dark when the kill switch is off', async () => {
      const live = await connect(superuser);
      vi.stubEnv('MCP_ENABLED', 'false');
      try {
        expect((await rpc(live.access_token, 'ping')).status).toBe(404);
        const metadata = await call(
          '@/pages/api/mcp/well-known/authorization-server.page',
          { method: 'GET' },
        );
        expect(metadata.status).toBe(404);
      } finally {
        vi.stubEnv('MCP_ENABLED', 'true');
      }
    });
  });
});
