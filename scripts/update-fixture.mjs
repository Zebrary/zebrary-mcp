// Refreshes the test fixture from the published catalogue: `npm run fixture [url]`.
import { writeFile } from 'node:fs/promises';

const url = process.argv[2] ?? 'https://zebrary.io/catalog.json';
const res = await fetch(url, { headers: { Accept: 'application/json' } });
if (!res.ok) throw new Error(`${url} answered HTTP ${res.status}`);
const catalog = await res.json();
await writeFile(new URL('../test/fixtures/catalog.json', import.meta.url), JSON.stringify(catalog, null, 2) + '\n');
console.log(`Fixture updated from ${url}: ${catalog.offers.length} offers.`);
