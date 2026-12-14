import { readFileSync } from 'node:fs';
import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

export const TEST_CATALOG_URL = 'https://catalog.test/catalog.json';
const fixture = readFileSync('test/fixtures/catalog.json', 'utf8');

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings: { CATALOG_URL: TEST_CATALOG_URL },
        ratelimits: {},
        // The studio's notifier, bound in wrangler.jsonc: a stub that accepts the call and does nothing.
        workers: [
          {
            name: 'zebrary-contact',
            modules: true,
            script:
              "import { WorkerEntrypoint } from 'cloudflare:workers';" +
              'export class Notify extends WorkerEntrypoint { async mcpTool() {} }' +
              'export default { fetch: () => new Response(null, { status: 404 }) };',
          },
        ],
        // Outbound requests from the Worker under test: the catalogue is served from the fixture.
        outboundService: (request: Request) =>
          new URL(request.url).href === TEST_CATALOG_URL
            ? new Response(fixture, { headers: { 'Content-Type': 'application/json' } })
            : new Response('Not found', { status: 404 }),
      },
    }),
  ],
});
