/**
 * The public catalogue, read from the Zebrary site at runtime.
 *
 * The site publishes it at `/catalog.json`. The Worker keeps the last good copy in memory, refreshes it every few
 * minutes, and keeps serving that copy when the site cannot be reached. A payload that does not match the expected
 * shape is rejected as a whole: a half-read catalogue never reaches a client.
 */

export type Lang = 'en' | 'fr';
export type Localized<T = string> = Record<Lang, T>;
export type Step = 'diagnostic' | 'build' | 'continuity';

export interface Offer {
  slug: string;
  name: Localized;
  line: string;
  step: Step;
  price: Localized;
  delay: Localized;
  payment: Localized | null;
  summary: Localized;
  for: Localized;
  access: Localized;
  domains: string[];
  get: Localized<string[]>;
  acceptance: Localized<string[]>;
  priceDrivers: Localized;
  /** What to do first when the offer's prerequisites are missing; empty when the offer has none. */
  notReady: Localized;
  searchTitle: Localized;
}

export interface Line {
  slug: string;
  name: Localized;
  tagline: Localized;
  offers: string[];
}

export interface Problem {
  text: Localized;
  line: string;
}

export interface Catalog {
  offers: Offer[];
  lines: Line[];
  problems: Problem[];
}

export class CatalogError extends Error {
  override name = 'CatalogError';
}

// --- Validation -----------------------------------------------------------------------------------------------------

const STEPS: readonly Step[] = ['diagnostic', 'build', 'continuity'];

type Json = Record<string, unknown>;
const isRecord = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);

function fail(path: string, expected: string): never {
  throw new CatalogError(`Invalid catalogue at ${path}: expected ${expected}.`);
}

function record(v: unknown, path: string): Json {
  return isRecord(v) ? v : fail(path, 'an object');
}

function string(v: unknown, path: string): string {
  return typeof v === 'string' ? v : fail(path, 'a string');
}

function strings(v: unknown, path: string): string[] {
  if (!Array.isArray(v)) fail(path, 'an array of strings');
  return v.map((x, i) => string(x, `${path}[${String(i)}]`));
}

function localized(v: unknown, path: string): Localized {
  const r = record(v, path);
  return { en: string(r.en, `${path}.en`), fr: string(r.fr, `${path}.fr`) };
}

function localizedList(v: unknown, path: string): Localized<string[]> {
  const r = record(v, path);
  return { en: strings(r.en, `${path}.en`), fr: strings(r.fr, `${path}.fr`) };
}

function list<T>(v: unknown, path: string, item: (x: unknown, path: string) => T): T[] {
  if (!Array.isArray(v) || v.length === 0) fail(path, 'a non-empty array');
  return v.map((x, i) => item(x, `${path}[${String(i)}]`));
}

function offer(v: unknown, path: string): Offer {
  const r = record(v, path);
  const step = string(r.step, `${path}.step`);
  if (!STEPS.includes(step as Step)) fail(`${path}.step`, STEPS.join(' | '));
  return {
    slug: string(r.slug, `${path}.slug`),
    name: localized(r.name, `${path}.name`),
    line: string(r.line, `${path}.line`),
    step: step as Step,
    price: localized(r.price, `${path}.price`),
    delay: localized(r.delay, `${path}.delay`),
    payment: r.payment === null ? null : localized(r.payment, `${path}.payment`),
    summary: localized(r.summary, `${path}.summary`),
    for: localized(r.for, `${path}.for`),
    access: localized(r.access, `${path}.access`),
    domains: strings(r.domains, `${path}.domains`),
    get: localizedList(r.get, `${path}.get`),
    acceptance: localizedList(r.acceptance, `${path}.acceptance`),
    priceDrivers: localized(r.priceDrivers, `${path}.priceDrivers`),
    // Optional: a catalogue published before this field existed stays valid.
    notReady: r.notReady === undefined ? { en: '', fr: '' } : localized(r.notReady, `${path}.notReady`),
    searchTitle: localized(r.searchTitle, `${path}.searchTitle`),
  };
}

function line(v: unknown, path: string): Line {
  const r = record(v, path);
  return {
    slug: string(r.slug, `${path}.slug`),
    name: localized(r.name, `${path}.name`),
    tagline: localized(r.tagline, `${path}.tagline`),
    offers: strings(r.offers, `${path}.offers`),
  };
}

function problem(v: unknown, path: string): Problem {
  const r = record(v, path);
  return { text: localized(r.text, `${path}.text`), line: string(r.line, `${path}.line`) };
}

/** Checks the shape and the cross references of a catalogue payload, keeping only the fields this server uses. */
export function parseCatalog(input: unknown): Catalog {
  const root = record(input, 'catalog');
  const catalog: Catalog = {
    offers: list(root.offers, 'offers', offer),
    lines: list(root.lines, 'lines', line),
    problems: list(root.problems, 'problems', problem),
  };
  const slugs = new Set(catalog.offers.map((o) => o.slug));
  const lineSlugs = new Set(catalog.lines.map((l) => l.slug));
  if (slugs.size !== catalog.offers.length) throw new CatalogError('Invalid catalogue: duplicate offer slug.');
  for (const o of catalog.offers) {
    if (!lineSlugs.has(o.line))
      throw new CatalogError(`Invalid catalogue: offer ${o.slug} has unknown line ${o.line}.`);
  }
  for (const l of catalog.lines) {
    for (const s of l.offers) {
      if (!slugs.has(s)) throw new CatalogError(`Invalid catalogue: line ${l.slug} lists unknown offer ${s}.`);
    }
  }
  for (const p of catalog.problems) {
    if (!lineSlugs.has(p.line))
      throw new CatalogError(`Invalid catalogue: a problem points to unknown line ${p.line}.`);
  }
  return catalog;
}

// --- Loading --------------------------------------------------------------------------------------------------------

/** How long a fetched catalogue is served before the next refresh. */
export const FRESH_MS = 5 * 60_000;
/** After a failed refresh, how long the stale copy is served before trying again. */
export const RETRY_MS = 30_000;
const TIMEOUT_MS = 5_000;

type Fetcher = (input: string, init?: RequestInit) => Promise<Response>;

let cached: { catalog: Catalog; expiresAt: number } | undefined;
let inflight: Promise<Catalog> | undefined;

async function download(url: string, fetcher: Fetcher): Promise<Catalog> {
  let res: Response;
  try {
    res = await fetcher(url, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cf: { cacheTtl: FRESH_MS / 1000, cacheEverything: true },
    });
  } catch (cause) {
    throw new CatalogError(`Catalogue unreachable at ${url}.`, { cause });
  }
  if (!res.ok) throw new CatalogError(`Catalogue request failed with HTTP ${String(res.status)}.`);
  let body: unknown;
  try {
    body = await res.json();
  } catch (cause) {
    throw new CatalogError('Catalogue is not valid JSON.', { cause });
  }
  return parseCatalog(body);
}

/**
 * Returns the catalogue, fetching it at most once per {@link FRESH_MS} per Worker instance. Concurrent callers share
 * one request. When a refresh fails, the last good copy is served and the next attempt waits {@link RETRY_MS}.
 * Throws {@link CatalogError} only when no copy has ever been loaded.
 */
export async function getCatalog(
  url: string,
  fetcher: Fetcher = fetch,
  now: () => number = Date.now,
): Promise<Catalog> {
  if (cached && now() < cached.expiresAt) return cached.catalog;
  inflight ??= download(url, fetcher)
    .then((catalog) => {
      cached = { catalog, expiresAt: now() + FRESH_MS };
      return catalog;
    })
    .finally(() => {
      inflight = undefined;
    });
  try {
    return await inflight;
  } catch (error) {
    if (!cached) throw error;
    console.warn(JSON.stringify({ event: 'catalog_refresh_failed', message: String(error) }));
    cached.expiresAt = now() + RETRY_MS;
    return cached.catalog;
  }
}

/** Forgets the in-memory copy. For tests. */
export function resetCatalogCache(): void {
  cached = undefined;
  inflight = undefined;
}
