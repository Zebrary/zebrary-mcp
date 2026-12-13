/**
 * Conformance against the official MCP TypeScript SDK (v2), in both protocol generations: if the reference client
 * can connect, discover and call everything, real clients can too.
 */
import { Client, StreamableHTTPClientTransport, type VersionNegotiationMode } from '@modelcontextprotocol/client';
import { exports } from 'cloudflare:workers';
import { afterEach, describe, expect, it } from 'vitest';
import { MODERN_VERSION } from '../src/protocol';
import { TOOLS } from '../src/tools';

let client: Client | undefined;

async function connect(mode: VersionNegotiationMode): Promise<Client> {
  const transport = new StreamableHTTPClientTransport(new URL('https://mcp.test/mcp'), {
    fetch: (url, init) => exports.default.fetch(new Request(url, init)),
  });
  client = new Client({ name: 'conformance', version: '0.0.0' }, { versionNegotiation: { mode } });
  await client.connect(transport);
  return client;
}

afterEach(async () => {
  await client?.close();
  client = undefined;
});

describe.each([
  ['2026-07-28 (pinned)', { pin: MODERN_VERSION }, MODERN_VERSION],
  ['auto negotiation', 'auto', MODERN_VERSION],
  ['2025 handshake (legacy)', 'legacy', '2025-11-25'],
] as const)('official SDK client, %s', (_, mode, version) => {
  it('connects, negotiates the expected revision, and reads the server identity', async () => {
    const c = await connect(mode);
    expect(c.getNegotiatedProtocolVersion()).toBe(version);
    expect(c.getServerVersion()).toMatchObject({ name: 'zebrary' });
    expect(c.getInstructions()).toContain('Zebrary');
  });

  it('lists every tool and the prompt', async () => {
    const c = await connect(mode);
    const { tools } = await c.listTools();
    expect(tools.map((t) => t.name)).toEqual(TOOLS.map((t) => t.name));
    const { prompts } = await c.listPrompts();
    expect(prompts.map((p) => p.name)).toEqual(['prepare-brief']);
  });

  it('runs the whole path: search, offer, template, check, prompt', async () => {
    const c = await connect(mode);
    const search = await c.callTool({
      name: 'search_offers',
      arguments: { situation: 'Our RAG assistant cites the wrong page of the manual' },
    });
    const offers = (search.structuredContent as { offers: { slug: string }[] }).offers;
    expect(offers[0]?.slug).toBe('agent-rag-audit');

    const offer = await c.callTool({ name: 'get_offer', arguments: { slug: 'agent-rag-audit' } });
    expect(offer.isError).toBeFalsy();
    expect(offer.structuredContent).toHaveProperty('acceptance_criteria');

    const template = await c.callTool({ name: 'get_brief_template', arguments: {} });
    const text = (template.structuredContent as { template: string }).template;
    const check = await c.callTool({ name: 'validate_brief', arguments: { brief: text } });
    expect(check.structuredContent).toMatchObject({ ready: false });

    const prompt = await c.getPrompt({ name: 'prepare-brief', arguments: { situation: 'RAG cites wrong pages' } });
    expect(prompt.messages[0]?.content).toMatchObject({ type: 'text' });
  });

  it('reports a bad argument as a tool error, not a failure', async () => {
    const c = await connect(mode);
    const result = await c.callTool({ name: 'get_offer', arguments: { slug: 'nope' } });
    expect(result.isError).toBe(true);
  });
});
