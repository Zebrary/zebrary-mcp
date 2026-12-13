/**
 * Search quality, measured: realistic buyer situations (English and French), each labelled with the offers that would
 * be a right answer. Fails when the share of right answers drops below the floor, so a change to the ranking or to the
 * catalogue cannot quietly make search worse.
 */
import { describe, expect, it } from 'vitest';
import { searchOffers } from '../src/search';
import situations from './eval/situations.json';
import { catalog } from './helpers';

/** Floors, set just under the measured scores; raise them when search improves. */
const MIN_HIT_AT_1 = 0.87;
const MIN_HIT_AT_3 = 0.97;

describe('search quality', () => {
  const runs = situations.map(({ situation, expected }) => {
    const found = searchOffers(catalog, situation).map((o) => o.slug);
    return {
      situation,
      expected,
      found,
      at1: expected.includes(found[0] ?? ''),
      at3: found.slice(0, 3).some((s) => expected.includes(s)),
    };
  });
  const rate = (key: 'at1' | 'at3') => runs.filter((r) => r[key]).length / runs.length;

  it('labels only offers that exist', () => {
    const slugs = new Set(catalog.offers.map((o) => o.slug));
    expect(situations.flatMap((s) => s.expected).filter((s) => !slugs.has(s))).toEqual([]);
  });

  it(`finds a right offer first in at least ${MIN_HIT_AT_1 * 100}% of situations, and in the top three in ${MIN_HIT_AT_3 * 100}%`, () => {
    const misses = runs
      .filter((r) => !r.at1)
      .map(
        (r) =>
          `${r.situation}\n    expected ${r.expected.join(' | ')}, got ${r.found.slice(0, 3).join(', ') || 'nothing'}`,
      );
    console.log(
      `search: hit@1 ${(rate('at1') * 100).toFixed(1)}%, hit@3 ${(rate('at3') * 100).toFixed(1)}% on ${runs.length} situations`,
    );
    if (misses.length) console.log(`not first:\n  ${misses.join('\n  ')}`);
    expect(rate('at1')).toBeGreaterThanOrEqual(MIN_HIT_AT_1);
    expect(rate('at3')).toBeGreaterThanOrEqual(MIN_HIT_AT_3);
  });
});
