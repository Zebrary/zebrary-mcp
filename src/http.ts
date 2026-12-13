/** HTTP plumbing around the JSON-RPC handler: CORS, Origin check, body limits. */

/** Largest POST body accepted: a brief is capped at 20,000 characters, so 64 KiB leaves room for the envelope. */
export const MAX_BODY_BYTES = 64 * 1024;

export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers':
    'Content-Type, Accept, Authorization, MCP-Protocol-Version, Mcp-Method, Mcp-Name, Mcp-Session-Id, Last-Event-ID',
  'Access-Control-Max-Age': '86400',
};

export const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS, ...headers },
  });

export const empty = (status: number, headers: Record<string, string> = {}) =>
  new Response(null, { status, headers: { ...CORS_HEADERS, ...headers } });

/**
 * The specification asks servers to validate `Origin` (it protects local servers from DNS rebinding). This server is
 * public and read-only: native clients send no `Origin`, and browser-based clients are accepted from any HTTPS page or
 * from localhost. Anything else (`null`, plain HTTP on a public host) is refused.
 */
export function isAllowedOrigin(origin: string | null): boolean {
  if (origin === null) return true;
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return false;
  }
  if (url.protocol === 'https:') return true;
  return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

export async function readBody(request: Request): Promise<{ ok: true; text: string } | { ok: false; status: number }> {
  const declared = Number(request.headers.get('content-length') ?? 0);
  if (declared > MAX_BODY_BYTES) return { ok: false, status: 413 };
  const buffer = await request.arrayBuffer();
  if (buffer.byteLength > MAX_BODY_BYTES) return { ok: false, status: 413 };
  return { ok: true, text: new TextDecoder().decode(buffer) };
}
