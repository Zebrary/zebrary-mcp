/**
 * Zebrary's public MCP server, on Cloudflare Workers.
 *
 * A prospect adds `https://mcp.zebrary.io/mcp` to their AI assistant (Claude, Cursor, VS Code…) to find the offer that
 * fits their situation and prepare a project brief. Streamable HTTP transport, JSON responses, no session, no
 * authentication, no storage: every request is answered on its own from the public catalogue.
 */
import { briefTemplate, HOW_TO_FILL } from './brief';
import { getCatalog } from './catalog';
import { CORS_HEADERS, empty, isAllowedOrigin, json, readBody } from './http';
import { ErrorCode, errorBody, handleBody } from './protocol';
import { SITE } from './site';

/** The rate limiter and the notifier are bound in production only: local runs and tests have neither. */
type Bindings = Omit<Env, 'RATE_LIMITER' | 'NOTIFY'> & {
  RATE_LIMITER?: RateLimit;
  NOTIFY?: { mcpTool(tool: string): Promise<void> };
};

/** Tool calls that tell the studio someone is looking closely: reported by tool name only, never with arguments. */
const NOTIFIED_TOOLS = new Set(['get_offer', 'validate_brief']);

/** Log fields come from the client: keep them short and never log arguments. */
const clip = (v: unknown) => (typeof v === 'string' ? v.slice(0, 64) : undefined);

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    // The brief template as plain Markdown, for assistants that read zebrary.io/connect.md without connecting.
    if (url.pathname === '/brief.md' && request.method === 'GET') {
      const text = [
        '<!--',
        'How to fill it:',
        ...HOW_TO_FILL.map((line) => `- ${line}`),
        '-->',
        '',
        briefTemplate(),
      ].join('\n');
      return new Response(text, {
        headers: {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Cache-Control': 'public, max-age=3600',
          ...CORS_HEADERS,
        },
      });
    }
    if (url.pathname !== '/mcp' && url.pathname !== '/') {
      return json({ error: 'Not found. The MCP endpoint is /mcp.' }, 404);
    }
    if (!isAllowedOrigin(request.headers.get('Origin'))) {
      return json(errorBody(null, ErrorCode.InvalidRequest, 'Origin not allowed'), 403);
    }
    if (request.method === 'OPTIONS') return empty(204);
    if (request.method === 'GET') {
      // No server-to-client stream: earlier clients that open one get a 405, as the specification allows.
      if ((request.headers.get('Accept') ?? '').includes('text/event-stream')) return empty(405, { Allow: 'POST' });
      return json({
        name: 'Zebrary MCP server',
        endpoint: `${url.origin}/mcp`,
        transport: 'streamable-http',
        documentation: 'https://github.com/Zebrary/zebrary-mcp',
        site: SITE,
      });
    }
    if (request.method !== 'POST') return empty(405, { Allow: 'GET, POST, OPTIONS' });

    if (env.RATE_LIMITER) {
      const key = request.headers.get('CF-Connecting-IP') ?? 'unknown';
      if (!(await env.RATE_LIMITER.limit({ key })).success) {
        return json(errorBody(null, ErrorCode.RateLimited, 'Too many requests'), 429, { 'Retry-After': '60' });
      }
    }

    const read = await readBody(request);
    if (!read.ok) return json(errorBody(null, ErrorCode.InvalidRequest, 'Request body too large'), read.status);
    let body: unknown;
    try {
      body = JSON.parse(read.text);
    } catch {
      return json(errorBody(null, ErrorCode.ParseError, 'Parse error'), 400);
    }

    const started = Date.now();
    const reply = await handleBody(body, {
      headers: request.headers,
      loadCatalog: () => getCatalog(env.CATALOG_URL),
    });
    console.log(
      JSON.stringify({
        event: 'rpc',
        // Cloudflare's request id: ties a log line to the edge request without identifying anyone.
        ray: request.headers.get('cf-ray') ?? undefined,
        method: Array.isArray(body) ? 'batch' : clip((body as { method?: unknown } | null)?.method),
        name: Array.isArray(body) ? undefined : clip((body as { params?: { name?: unknown } } | null)?.params?.name),
        status: reply.status,
        ms: Date.now() - started,
      }),
    );
    const call = Array.isArray(body) ? undefined : (body as { method?: unknown; params?: { name?: unknown } } | null);
    if (env.NOTIFY && reply.status === 200 && call?.method === 'tools/call') {
      const name = call.params?.name;
      if (typeof name === 'string' && NOTIFIED_TOOLS.has(name))
        ctx.waitUntil(
          env.NOTIFY.mcpTool(name).catch((error: unknown) => {
            console.warn(JSON.stringify({ event: 'notify_failed', message: String(error) }));
          }),
        );
    }
    return reply.body === undefined ? empty(reply.status) : json(reply.body, reply.status);
  },
} satisfies ExportedHandler<Bindings>;
