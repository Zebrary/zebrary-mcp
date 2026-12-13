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
        // Outbound requests from the Worker under test: the catalogue is served from the fixture.
        outboundService: (request: Request) =>
          new URL(request.url).href === TEST_CATALOG_URL
            ? new Response(fixture, { headers: { 'Content-Type': 'application/json' } })
            : new Response('Not found', { status: 404 }),
      },
    }),
  ],
});
