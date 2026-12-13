import { afterEach, describe, expect, it, vi } from 'vitest';
import { CatalogError, FRESH_MS, getCatalog, parseCatalog, resetCatalogCache, RETRY_MS } from '../src/catalog';
import { rawFixture } from './helpers';

const clone = () =>
  structuredClone(rawFixture) as { offers: Record<string, unknown>[]; lines: Record<string, unknown>[] };

describe('parseCatalog', () => {
  it('accepts the published catalogue', () => {
    const catalog = parseCatalog(rawFixture);
    expect(catalog.offers.length).toBeGreaterThan(10);
    expect(catalog.lines.length).toBeGreaterThan(3);
  });

  it('names the path of a missing field', () => {
    const data = clone();
    delete data.offers[0]?.summary;
    expect(() => parseCatalog(data)).toThrow(/offers\[0\]\.summary/);
  });

  it('accepts a catalogue published before notReady existed', () => {
    const data = clone();
    for (const o of data.offers) delete o.notReady;
    expect(parseCatalog(data).offers[0]?.notReady).toEqual({ en: '', fr: '' });
  });

  it('rejects an unknown step', () => {
    const data = clone();
    data.offers[0] = { ...data.offers[0], step: 'consulting' };
    expect(() => parseCatalog(data)).toThrow(CatalogError);
  });

  it('rejects broken cross references', () => {
    const unknownLine = clone();
    unknownLine.offers[0] = { ...unknownLine.offers[0], line: 'nowhere' };
    expect(() => parseCatalog(unknownLine)).toThrow(/unknown line/);

    const unknownOffer = clone();
    unknownOffer.lines[0] = { ...unknownOffer.lines[0], offers: ['ghost'] };
    expect(() => parseCatalog(unknownOffer)).toThrow(/unknown offer ghost/);
  });

  it('rejects duplicate slugs', () => {
    const data = clone();
    data.offers.push(data.offers[0] ?? {});
    expect(() => parseCatalog(data)).toThrow(/duplicate/);
  });

  it('rejects a payload that is not a catalogue', () => {
    expect(() => parseCatalog([])).toThrow(CatalogError);
    expect(() => parseCatalog({ offers: [] })).toThrow(CatalogError);
  });
});

describe('getCatalog', () => {
  afterEach(() => {
    resetCatalogCache();
  });

  const URL = 'https://catalog.test/catalog.json';
  const ok = () => Promise.resolve(Response.json(rawFixture));

  it('fetches once while the copy is fresh', async () => {
    let t = 0;
    const fetcher = vi.fn(ok);
    await getCatalog(URL, fetcher, () => t);
    t += FRESH_MS - 1;
    await getCatalog(URL, fetcher, () => t);
    expect(fetcher).toHaveBeenCalledTimes(1);
    t += 2;
    await getCatalog(URL, fetcher, () => t);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('shares one request between concurrent callers', async () => {
    const fetcher = vi.fn(ok);
    await Promise.all([getCatalog(URL, fetcher), getCatalog(URL, fetcher), getCatalog(URL, fetcher)]);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('serves the last good copy when the site fails, and retries later', async () => {
    let t = 0;
    const first = await getCatalog(URL, ok, () => t);
    t += FRESH_MS;
    const failing = vi.fn(() => Promise.resolve(new Response('down', { status: 503 })));
    expect(await getCatalog(URL, failing, () => t)).toBe(first);
    t += RETRY_MS - 1;
    await getCatalog(URL, failing, () => t);
    expect(failing).toHaveBeenCalledTimes(1);
    t += 2;
    await getCatalog(URL, failing, () => t);
    expect(failing).toHaveBeenCalledTimes(2);
  });

  it('keeps the last good copy when the site serves an invalid catalogue', async () => {
    let t = 0;
    const first = await getCatalog(URL, ok, () => t);
    t += FRESH_MS;
    const invalid = () => Promise.resolve(Response.json({ offers: 'nope' }));
    expect(await getCatalog(URL, invalid, () => t)).toBe(first);
  });

  it('throws when no copy was ever loaded', async () => {
    const unreachable = () => Promise.reject(new TypeError('network down'));
    await expect(getCatalog(URL, unreachable)).rejects.toThrow(/unreachable/);
    const notJson = () => Promise.resolve(new Response('<html>', { status: 200 }));
    await expect(getCatalog(URL, notJson)).rejects.toThrow(/not valid JSON/);
  });
});
