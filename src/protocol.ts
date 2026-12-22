/**
 * MCP over JSON-RPC, for two generations of clients on one endpoint.
 *
 * - Revision 2026-07-28 (stateless): no handshake. Each request carries its protocol version in
 *   `params._meta["io.modelcontextprotocol/protocolVersion"]`, mirrored in the `MCP-Protocol-Version`, `Mcp-Method`
 *   and (for `tools/call` and `prompts/get`) `Mcp-Name` headers, which must agree with the body. Capabilities are
 *   read with `server/discover`, and every result carries `resultType` and the server's identity in `_meta`.
 * - Revisions 2025-03-26 to 2025-11-25: an `initialize` request negotiates the version. This server keeps no session
 *   and mints no session id, so every later request is answered on its own, exactly like a modern one.
 *
 * A request that opens with `initialize` is served under the earlier rules; one that carries the modern `_meta`
 * version is served under 2026-07-28.
 */
import pkg from '../package.json';
import type { Catalog } from './catalog';
import { getPrompt, PROMPTS, UnknownPromptError } from './prompts';
import { SITE } from './site';
import { callTool, TOOLS, UnknownToolError } from './tools';

export const MODERN_VERSION = '2026-07-28';
export const LEGACY_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26'] as const;
/** Assumed when an earlier client omits the version header (allowed by the specification for 2025-03-26 clients). */
const DEFAULT_LEGACY_VERSION = '2025-03-26';

export const SERVER_VERSION = pkg.version;
export const SERVER_INFO = {
  name: 'zebrary',
  title: 'Zebrary',
  version: SERVER_VERSION,
  description: 'Find the Zebrary offer that fits your situation and prepare a project brief.',
  websiteUrl: SITE,
};

export const INSTRUCTIONS =
  `Zebrary (${SITE}) is an independent applied AI studio: it audits, builds and monitors LLM agents, RAG systems and ` +
  'machine learning models, and measures everything it touches: a baseline before, the number after. Every offer has ' +
  'a written scope and acceptance criteria. Diagnostics have a fixed price and are ordered directly, without a call; ' +
  'builds and continuity show a starting price and are quoted at a fixed price once scoped; ' +
  'builds start from a brief emailed to the studio. Use search_offers and get_offer to find the offer that fits the ' +
  "user's situation. To write a brief, call get_brief_template first: it says how to fill it in; then validate_brief. Answers " +
  'are in English: talk to your user in their language. Never put credentials or secrets in a brief.';

/** Tools and prompts only change with a deploy: clients may cache the lists for an hour. */
const LIST_TTL_MS = 3_600_000;

const META = {
  protocolVersion: 'io.modelcontextprotocol/protocolVersion',
  serverInfo: 'io.modelcontextprotocol/serverInfo',
} as const;

export const ErrorCode = {
  ParseError: -32700,
  InvalidRequest: -32600,
  MethodNotFound: -32601,
  InvalidParams: -32602,
  InternalError: -32603,
  RateLimited: -32000,
  HeaderMismatch: -32020,
  UnsupportedProtocolVersion: -32022,
} as const;

type Id = string | number | null;

export interface Reply {
  status: number;
  /** Absent for an accepted notification (HTTP 202, no body). */
  body?: unknown;
}

export interface Context {
  headers: Headers;
  loadCatalog: () => Promise<Catalog>;
}

class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
    readonly status = 200,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export const errorBody = (id: Id, code: number, message: string, data?: unknown) => ({
  jsonrpc: '2.0' as const,
  id,
  error: { code, message, ...(data !== undefined && { data }) },
});

/** Decodes an `Mcp-Name` header value, which carries non-ASCII names as `=?base64?…?=`. */
export function decodeHeaderValue(value: string): string {
  const m = /^=\?base64\?([A-Za-z0-9+/=]*)\?=$/.exec(value);
  if (!m?.[1]) return value;
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(m[1]), (c) => c.charCodeAt(0)));
  } catch {
    return value;
  }
}

type Era = { kind: 'modern'; version: string } | { kind: 'legacy'; version: string };

/** Decides which rules apply to a request, and checks the headers that the modern revision requires. */
function resolveEra(method: string, params: Record<string, unknown>, headers: Headers): Era {
  const meta = isRecord(params._meta) ? params._meta : undefined;
  const bodyVersion = meta?.[META.protocolVersion];
  const headerVersion = headers.get('mcp-protocol-version');

  if (method !== 'initialize' && (bodyVersion !== undefined || headerVersion === MODERN_VERSION)) {
    if (typeof bodyVersion !== 'string') {
      throw new RpcError(ErrorCode.HeaderMismatch, `_meta["${META.protocolVersion}"] is required.`, 400);
    }
    if (bodyVersion !== MODERN_VERSION) {
      throw new RpcError(ErrorCode.UnsupportedProtocolVersion, 'Unsupported protocol version.', 400, {
        supported: [MODERN_VERSION],
        requested: bodyVersion,
      });
    }
    if (headerVersion !== bodyVersion) {
      throw new RpcError(
        ErrorCode.HeaderMismatch,
        'MCP-Protocol-Version header is missing or differs from the body.',
        400,
      );
    }
    if (headers.get('mcp-method') !== method) {
      throw new RpcError(ErrorCode.HeaderMismatch, 'Mcp-Method header is missing or differs from the body.', 400);
    }
    if (method === 'tools/call' || method === 'prompts/get') {
      const name = headers.get('mcp-name');
      if (name === null || decodeHeaderValue(name) !== params.name) {
        throw new RpcError(ErrorCode.HeaderMismatch, 'Mcp-Name header is missing or differs from the body.', 400);
      }
    }
    return { kind: 'modern', version: bodyVersion };
  }

  if (headerVersion !== null && !(LEGACY_VERSIONS as readonly string[]).includes(headerVersion)) {
    throw new RpcError(ErrorCode.UnsupportedProtocolVersion, 'Unsupported protocol version.', 400, {
      supported: [MODERN_VERSION, ...LEGACY_VERSIONS],
      requested: headerVersion,
    });
  }
  return { kind: 'legacy', version: headerVersion ?? DEFAULT_LEGACY_VERSION };
}

async function dispatch(method: string, params: Record<string, unknown>, era: Era, ctx: Context): Promise<unknown> {
  const modern = era.kind === 'modern';
  const complete = (result: Record<string, unknown>) =>
    modern ? { resultType: 'complete', ...result, _meta: { [META.serverInfo]: SERVER_INFO } } : result;
  const cacheable = modern ? { ttlMs: LIST_TTL_MS, cacheScope: 'public' } : {};

  switch (method) {
    case 'server/discover':
      if (!modern) break;
      return complete({
        supportedVersions: [MODERN_VERSION],
        capabilities: { tools: {}, prompts: {} },
        instructions: INSTRUCTIONS,
        ttlMs: LIST_TTL_MS,
        cacheScope: 'public',
      });
    case 'initialize': {
      const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
      return {
        protocolVersion: (LEGACY_VERSIONS as readonly string[]).includes(asked) ? asked : LEGACY_VERSIONS[0],
        capabilities: { tools: { listChanged: false }, prompts: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      };
    }
    case 'ping':
      if (modern) break;
      return {};
    case 'tools/list':
      return complete({ tools: TOOLS, ...cacheable });
    case 'tools/call': {
      if (typeof params.name !== 'string') throw new RpcError(ErrorCode.InvalidParams, 'params.name is required.');
      const args = params.arguments ?? {};
      if (!isRecord(args)) throw new RpcError(ErrorCode.InvalidParams, 'params.arguments must be an object.');
      try {
        return complete({ ...(await callTool(params.name, args, ctx.loadCatalog)) });
      } catch (error) {
        if (error instanceof UnknownToolError) {
          throw new RpcError(ErrorCode.InvalidParams, `Unknown tool: ${params.name}`);
        }
        throw error;
      }
    }
    case 'prompts/list':
      return complete({ prompts: PROMPTS, ...cacheable });
    case 'prompts/get': {
      if (typeof params.name !== 'string') throw new RpcError(ErrorCode.InvalidParams, 'params.name is required.');
      const args = params.arguments ?? {};
      if (!isRecord(args)) throw new RpcError(ErrorCode.InvalidParams, 'params.arguments must be an object.');
      try {
        return complete(getPrompt(params.name, args));
      } catch (error) {
        if (error instanceof UnknownPromptError) {
          throw new RpcError(ErrorCode.InvalidParams, `Unknown prompt: ${params.name}`);
        }
        throw error;
      }
    }
  }
  throw new RpcError(ErrorCode.MethodNotFound, `Method not found: ${method}`, modern ? 404 : 200);
}

/** Answers one JSON-RPC message. `batched` forbids the modern revision, which takes a single message per request. */
export async function handleMessage(message: unknown, ctx: Context, batched = false): Promise<Reply> {
  if (!isRecord(message) || message.jsonrpc !== '2.0' || typeof message.method !== 'string') {
    const id =
      isRecord(message) && (typeof message.id === 'string' || typeof message.id === 'number') ? message.id : null;
    return { status: 400, body: errorBody(id, ErrorCode.InvalidRequest, 'Invalid request') };
  }
  const { method } = message;
  const isNotification = !('id' in message);
  const id: Id = typeof message.id === 'string' || typeof message.id === 'number' ? message.id : null;

  if (isNotification) {
    return method.startsWith('notifications/')
      ? { status: 202 }
      : { status: 400, body: errorBody(null, ErrorCode.InvalidRequest, 'Requests need an id.') };
  }
  if (id === null)
    return { status: 400, body: errorBody(null, ErrorCode.InvalidRequest, 'id must be a string or a number.') };

  const params = message.params ?? {};
  try {
    if (!isRecord(params)) throw new RpcError(ErrorCode.InvalidParams, 'params must be an object.', 400);
    const era = resolveEra(method, params, ctx.headers);
    if (batched && era.kind === 'modern') {
      throw new RpcError(ErrorCode.InvalidRequest, `Batches are not supported in ${MODERN_VERSION}.`, 400);
    }
    return { status: 200, body: { jsonrpc: '2.0', id, result: await dispatch(method, params, era, ctx) } };
  } catch (error) {
    if (error instanceof RpcError) {
      return { status: error.status, body: errorBody(id, error.code, error.message, error.data) };
    }
    console.error(JSON.stringify({ event: 'internal_error', method, message: String(error) }));
    return { status: 500, body: errorBody(id, ErrorCode.InternalError, 'Internal error') };
  }
}

/** Answers a POST body: one message, or a batch from an earlier client. */
export async function handleBody(body: unknown, ctx: Context): Promise<Reply> {
  if (!Array.isArray(body)) return handleMessage(body, ctx);
  if (body.length === 0) return { status: 400, body: errorBody(null, ErrorCode.InvalidRequest, 'Empty batch') };
  const replies = await Promise.all(body.map((m) => handleMessage(m, ctx, true)));
  const bodies = replies.flatMap((r) => (r.body === undefined ? [] : [r.body]));
  return bodies.length ? { status: 200, body: bodies } : { status: 202 };
}
