import { exports } from 'cloudflare:workers';
import fixture from './fixtures/catalog.json';
import { parseCatalog, type Catalog } from '../src/catalog';
import { MODERN_VERSION } from '../src/protocol';

export const catalog: Catalog = parseCatalog(fixture);
export const rawFixture: unknown = fixture;

const ENDPOINT = 'https://mcp.test/mcp';

export function post(body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  return exports.default.fetch(
    new Request(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  );
}

export function get(headers: Record<string, string> = {}, path = '/mcp'): Promise<Response> {
  return exports.default.fetch(new Request(`https://mcp.test${path}`, { headers }));
}

let nextId = 1;

/** A request from a 2026-07-28 client: version in `_meta` and in the headers. */
export function modern(
  method: string,
  params: Record<string, unknown> = {},
  extraHeaders: Record<string, string> = {},
) {
  const headers: Record<string, string> = { 'MCP-Protocol-Version': MODERN_VERSION, 'Mcp-Method': method };
  if ((method === 'tools/call' || method === 'prompts/get') && typeof params.name === 'string') {
    headers['Mcp-Name'] = params.name;
  }
  const body = {
    jsonrpc: '2.0',
    id: nextId++,
    method,
    params: {
      ...params,
      _meta: {
        'io.modelcontextprotocol/protocolVersion': MODERN_VERSION,
        'io.modelcontextprotocol/clientInfo': { name: 'test-client', version: '0.0.0' },
        'io.modelcontextprotocol/clientCapabilities': {},
      },
    },
  };
  return post(body, { ...headers, ...extraHeaders });
}

/** A request from an earlier client, after `initialize`. */
export function legacy(method: string, params: Record<string, unknown> = {}, version = '2025-11-25') {
  return post({ jsonrpc: '2.0', id: nextId++, method, params }, { 'MCP-Protocol-Version': version });
}

export interface RpcResponse {
  jsonrpc: '2.0';
  id: string | number | null;
  result?: Record<string, unknown>;
  error?: { code: number; message: string; data?: unknown };
}

export async function rpc(response: Promise<Response>): Promise<{ status: number; body: RpcResponse }> {
  const res = await response;
  return { status: res.status, body: await res.json<RpcResponse>() };
}

/** Enough of JSON Schema to check our own output schemas: type, properties, required, items, enum. */
export function conforms(value: unknown, schema: Record<string, unknown>, path = '$'): string[] {
  const errors: string[] = [];
  const type = schema.type;
  if (type === 'object') {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return [`${path}: not an object`];
    const record = value as Record<string, unknown>;
    for (const key of (schema.required as string[] | undefined) ?? []) {
      if (!(key in record)) errors.push(`${path}.${key}: missing`);
    }
    const props = (schema.properties as Record<string, Record<string, unknown>> | undefined) ?? {};
    for (const [key, sub] of Object.entries(props)) {
      if (key in record) errors.push(...conforms(record[key], sub, `${path}.${key}`));
    }
  } else if (type === 'array') {
    if (!Array.isArray(value)) return [`${path}: not an array`];
    const items = schema.items as Record<string, unknown> | undefined;
    if (items) value.forEach((v, i) => errors.push(...conforms(v, items, `${path}[${i}]`)));
  } else if (type === 'string' || type === 'boolean' || type === 'number') {
    if (typeof value !== type) errors.push(`${path}: not a ${type}`);
    if (Array.isArray(schema.enum) && !schema.enum.includes(value)) errors.push(`${path}: not in enum`);
  }
  return errors;
}
