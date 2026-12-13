import { describe, expect, it } from 'vitest';
import { LEGACY_VERSIONS, MODERN_VERSION } from '../src/protocol';
import { TOOLS } from '../src/tools';
import { conforms, get, legacy, modern, post, rpc } from './helpers';

describe('earlier clients (2025-03-26 to 2025-11-25)', () => {
  it.each(LEGACY_VERSIONS)('negotiates %s on initialize', async (version) => {
    const { status, body } = await rpc(
      post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: version, capabilities: {} } }),
    );
    expect(status).toBe(200);
    expect(body.result).toMatchObject({
      protocolVersion: version,
      serverInfo: { name: 'zebrary' },
      capabilities: { tools: {}, prompts: {} },
    });
    expect(body.result?.instructions).toBeTypeOf('string');
  });

  it('answers an unknown version with the latest earlier one', async () => {
    const { body } = await rpc(
      post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } }),
    );
    expect(body.result?.protocolVersion).toBe(LEGACY_VERSIONS[0]);
  });

  it('mints no session id', async () => {
    const res = await post({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } });
    expect(res.headers.get('Mcp-Session-Id')).toBeNull();
  });

  it('accepts the initialized notification with 202 and no body', async () => {
    const res = await post(
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { 'MCP-Protocol-Version': '2025-11-25' },
    );
    expect(res.status).toBe(202);
    expect(await res.text()).toBe('');
  });

  it('lists tools without the modern fields', async () => {
    const { body } = await rpc(legacy('tools/list'));
    expect((body.result?.tools as unknown[]).length).toBe(TOOLS.length);
    expect(body.result).not.toHaveProperty('resultType');
    expect(body.result).not.toHaveProperty('ttlMs');
  });

  it('answers ping', async () => {
    const { body } = await rpc(legacy('ping'));
    expect(body.result).toEqual({});
  });

  it('assumes 2025-03-26 when the version header is absent', async () => {
    const { status } = await rpc(post({ jsonrpc: '2.0', id: 1, method: 'tools/list' }));
    expect(status).toBe(200);
  });

  it('rejects an unsupported version header', async () => {
    const { status, body } = await rpc(legacy('tools/list', {}, '1999-01-01'));
    expect(status).toBe(400);
    expect(body.error).toMatchObject({ code: -32022, data: { requested: '1999-01-01' } });
  });

  it('answers a batch', async () => {
    const res = await post(
      [
        { jsonrpc: '2.0', id: 1, method: 'ping' },
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      ],
      { 'MCP-Protocol-Version': '2025-03-26' },
    );
    const body = await res.json<{ id: number }[]>();
    expect(body.map((r) => r.id)).toEqual([1, 2]);
  });
});

describe(`modern clients (${MODERN_VERSION})`, () => {
  it('describes the server on server/discover', async () => {
    const { status, body } = await rpc(modern('server/discover'));
    expect(status).toBe(200);
    expect(body.result).toMatchObject({
      resultType: 'complete',
      supportedVersions: [MODERN_VERSION],
      capabilities: { tools: {}, prompts: {} },
      cacheScope: 'public',
      _meta: { 'io.modelcontextprotocol/serverInfo': { name: 'zebrary' } },
    });
    expect(body.result?.ttlMs).toBeGreaterThan(0);
  });

  it('lists tools and prompts as cacheable results', async () => {
    for (const method of ['tools/list', 'prompts/list']) {
      const { body } = await rpc(modern(method));
      expect(body.result).toMatchObject({ resultType: 'complete', cacheScope: 'public' });
    }
  });

  it('has no ping and no initialize-only behaviour', async () => {
    const { status, body } = await rpc(modern('ping'));
    expect(status).toBe(404);
    expect(body.error?.code).toBe(-32601);
  });

  it('rejects a body version the server does not support', async () => {
    const res = await post(
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/list',
        params: { _meta: { 'io.modelcontextprotocol/protocolVersion': '2027-03-30' } },
      },
      { 'MCP-Protocol-Version': '2027-03-30', 'Mcp-Method': 'tools/list' },
    );
    expect(res.status).toBe(400);
    expect((await res.json<{ error: unknown }>()).error).toMatchObject({
      code: -32022,
      data: { supported: [MODERN_VERSION], requested: '2027-03-30' },
    });
  });

  it.each([
    ['a version header that differs from the body', { 'MCP-Protocol-Version': '2025-11-25' }],
    ['an Mcp-Method header that differs from the body', { 'Mcp-Method': 'prompts/list' }],
  ])('rejects %s', async (_, headers) => {
    const { status, body } = await rpc(modern('tools/list', {}, headers));
    expect(status).toBe(400);
    expect(body.error?.code).toBe(-32020);
  });

  it('rejects a modern header without the body version', async () => {
    const { status, body } = await rpc(
      post(
        { jsonrpc: '2.0', id: 1, method: 'tools/list' },
        { 'MCP-Protocol-Version': MODERN_VERSION, 'Mcp-Method': 'tools/list' },
      ),
    );
    expect(status).toBe(400);
    expect(body.error?.code).toBe(-32020);
  });

  it('checks Mcp-Name on tools/call, including its base64 form', async () => {
    const params = { name: 'get_brief_template', arguments: {} };
    const wrong = await rpc(modern('tools/call', params, { 'Mcp-Name': 'list_offers' }));
    expect(wrong.body.error?.code).toBe(-32020);
    const encoded = await rpc(modern('tools/call', params, { 'Mcp-Name': `=?base64?${btoa('get_brief_template')}?=` }));
    expect(encoded.body.result?.resultType).toBe('complete');
  });

  it('refuses batches', async () => {
    const message = {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/list',
      params: { _meta: { 'io.modelcontextprotocol/protocolVersion': MODERN_VERSION } },
    };
    const res = await post([message], { 'MCP-Protocol-Version': MODERN_VERSION, 'Mcp-Method': 'tools/list' });
    const [reply] = await res.json<{ error: { code: number } }[]>();
    expect(reply?.error.code).toBe(-32600);
  });
});

describe('tools', () => {
  const call = (name: string, args: Record<string, unknown> = {}) =>
    rpc(modern('tools/call', { name, arguments: args }));

  it.each([
    ['search_offers', { situation: 'Our RAG cites the wrong source' }],
    ['search_offers', { situation: 'banana pancake recipe' }],
    ['get_offer', { slug: 'cost-latency-audit' }],
    ['list_offers', {}],
    ['get_brief_template', {}],
    ['validate_brief', { brief: '## Problem\nIt breaks.' }],
  ])('%s returns structured content matching its output schema (%j)', async (name, args) => {
    const { body } = await rpc(modern('tools/call', { name, arguments: args }));
    const result = body.result as { structuredContent: unknown; isError?: boolean; content: { text: string }[] };
    expect(result.isError).toBeUndefined();
    const tool = TOOLS.find((t) => t.name === name);
    expect(conforms(result.structuredContent, tool?.outputSchema as Record<string, unknown>)).toEqual([]);
    expect(result.content[0]?.text.length).toBeGreaterThan(0);
  });

  it('search_offers reads the catalogue served by the site', async () => {
    const { body } = await call('search_offers', { situation: 'Quel modèle choisir pour notre assistant ?' });
    const offers = (body.result?.structuredContent as { offers: { slug: string; name: string; url_fr: string }[] })
      .offers;
    expect(offers[0]?.slug).toBe('model-selection-report');
    expect(offers[0]?.name).toBe('Model Selection Report');
    expect(offers[0]?.url_fr).toBe('https://zebrary.io/fr/offres/model-selection-report');
  });

  it('get_offer mentions the credit on diagnostics only', async () => {
    const diagnostic = await call('get_offer', { slug: 'cost-latency-audit' });
    expect(diagnostic.body.result?.structuredContent).toHaveProperty('credit');
    const build = await call('get_offer', { slug: 'cost-latency-sprint' });
    expect(build.body.result?.structuredContent).not.toHaveProperty('credit');
  });

  it('get_offer says where to start when the prerequisites are missing, only where the catalogue says so', async () => {
    const audit = await call('get_offer', { slug: 'agent-rag-audit' });
    expect((audit.body.result?.structuredContent as { if_not_ready: string }).if_not_ready).toMatch(
      /Reliability Sprint/,
    );
    const build = await call('get_offer', { slug: 'reliability-sprint' });
    expect(build.body.result?.structuredContent).not.toHaveProperty('if_not_ready');
  });

  it('get_offer says how to start: direct order for a diagnostic, brief for a build', async () => {
    const diagnostic = await call('get_offer', { slug: 'cost-latency-audit' });
    expect((diagnostic.body.result?.structuredContent as { how_to_start: string }).how_to_start).toContain(
      'https://zebrary.io/offers/cost-latency-audit',
    );
    const build = await call('get_offer', { slug: 'cost-latency-sprint' });
    expect((build.body.result?.structuredContent as { how_to_start: string }).how_to_start).toMatch(/brief/);
  });

  it.each([
    ['get_offer', { slug: 'unknown' }, /Unknown offer/],
    ['get_offer', {}, /slug is required/],
    ['search_offers', { situation: '   ' }, /situation is required/],
    ['validate_brief', { brief: 'x'.repeat(20_001) }, /too long/],
  ])('%s reports bad arguments as a tool error', async (name, args, message) => {
    const { body } = await call(name, args);
    expect(body.result?.isError).toBe(true);
    expect((body.result?.content as { text: string }[])[0]?.text).toMatch(message);
  });

  it('an unknown tool is a protocol error', async () => {
    const { body } = await call('drop_tables');
    expect(body.error?.code).toBe(-32602);
  });
});

describe('prompts', () => {
  it('builds prepare-brief with the situation and the user language rule', async () => {
    const { body } = await rpc(
      modern('prompts/get', { name: 'prepare-brief', arguments: { situation: 'Notre RAG se trompe' } }),
    );
    const text = (body.result?.messages as { content: { text: string } }[])[0]?.content.text;
    expect(text).toContain('My situation: Notre RAG se trompe');
    expect(text).toContain('in my language');
    expect(text).toContain('how_to_fill');
    expect(text).toContain('hello@zebrary.io');
  });

  it('an unknown prompt is a protocol error', async () => {
    const { body } = await rpc(modern('prompts/get', { name: 'nope' }));
    expect(body.error?.code).toBe(-32602);
  });
});

describe('HTTP', () => {
  it('describes itself to a browser', async () => {
    const res = await get();
    expect(await res.json()).toMatchObject({ endpoint: 'https://mcp.test/mcp', transport: 'streamable-http' });
  });

  it('serves the brief template as Markdown for assistants without MCP', async () => {
    const res = await get({}, '/brief.md');
    expect(res.headers.get('Content-Type')).toContain('text/markdown');
    const text = await res.text();
    expect(text).toContain('# Project brief for Zebrary');
    expect(text).toContain('How to fill it:');
  });

  it('opens no event stream', async () => {
    expect((await get({ Accept: 'text/event-stream' })).status).toBe(405);
  });

  it('answers 404 outside the endpoint', async () => {
    expect((await get({}, '/admin')).status).toBe(404);
  });

  it.each([
    [null, 200],
    ['https://claude.ai', 200],
    ['http://localhost:6274', 200],
    ['null', 403],
    ['http://evil.example', 403],
  ])('Origin %s gets %i', async (origin, expected) => {
    const res = await post({ jsonrpc: '2.0', id: 1, method: 'ping' }, origin ? { Origin: origin } : {});
    expect(res.status).toBe(expected);
  });

  it('answers a CORS preflight', async () => {
    const res = await exports_fetch('OPTIONS');
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Headers')).toContain('Mcp-Method');
  });

  it('rejects malformed JSON, invalid messages and oversized bodies', async () => {
    expect((await post('{not json')).status).toBe(400);
    expect((await rpc(post({ jsonrpc: '1.0', id: 1, method: 'ping' }))).body.error?.code).toBe(-32600);
    expect((await post({ jsonrpc: '2.0', id: 1, method: 'ping', params: { pad: 'x'.repeat(70_000) } })).status).toBe(
      413,
    );
  });

  it('rejects a request without an id that is not a notification', async () => {
    expect((await post({ jsonrpc: '2.0', method: 'tools/list' })).status).toBe(400);
  });
});

async function exports_fetch(method: string) {
  const { exports } = await import('cloudflare:workers');
  return exports.default.fetch(
    new Request('https://mcp.test/mcp', { method, headers: { Origin: 'https://claude.ai' } }),
  );
}

describe('entry module', () => {
  it('exports the handler only (the Workers runtime rejects any other export)', async () => {
    expect(Object.keys(await import('../src/index'))).toEqual(['default']);
  });
});
