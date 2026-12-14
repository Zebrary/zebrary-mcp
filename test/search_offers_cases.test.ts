/**
 * Buyer situations, each with the offer a buyer should see first (and, for some, a second offer that is also an
 * acceptable first answer), plus off-topic situations that must get no offer. Prints top-1 and top-3 scores and the
 * misses; fails below the floors.
 */
import { describe, expect, it } from 'vitest';
import { searchOffers } from '../src/search';
import cases from './eval/search_offers_cases.json';
import { catalog } from './helpers';

interface Case {
  situation: string;
  /** null: off-topic, no offer should come back */
  expected: string | null;
  accepted?: string[];
}

/** Floors, set just under the measured scores; raise them when search improves. */
const MIN_TOP_1 = 0.95;
const MIN_TOP_3 = 1;

const all = cases as Case[];
const positives = all
  .filter((c): c is Case & { expected: string } => c.expected !== null)
  .map((c) => {
    const right = [c.expected, ...(c.accepted ?? [])];
    const found = searchOffers(catalog, c.situation).map((o) => o.slug);
    return {
      ...c,
      right,
      found,
      top1: right.includes(found[0] ?? ''),
      top3: found.slice(0, 3).some((s) => right.includes(s)),
    };
  });
const negatives = all.filter((c) => c.expected === null);

describe('search_offers on buyer cases', () => {
  it('labels only offers that exist', () => {
    const slugs = new Set(catalog.offers.map((o) => o.slug));
    expect(positives.flatMap((r) => r.right).filter((s) => !slugs.has(s))).toEqual([]);
  });

  it(`ranks a right offer first in at least ${MIN_TOP_1 * 100}% of cases, and in the top three in ${MIN_TOP_3 * 100}%`, () => {
    const rate = (key: 'top1' | 'top3') => positives.filter((r) => r[key]).length / positives.length;
    const misses = positives
      .filter((r) => !r.top1)
      .map(
        (r) =>
          `${r.situation}\n    expected ${r.right.join(' | ')}, got ${r.found.slice(0, 3).join(', ') || 'nothing'}`,
      );
    console.log(
      `search_offers cases: top-1 ${positives.filter((r) => r.top1).length}/${positives.length}, top-3 ${positives.filter((r) => r.top3).length}/${positives.length}`,
    );
    if (misses.length) console.log(`not first:\n  ${misses.join('\n  ')}`);
    expect(rate('top1')).toBeGreaterThanOrEqual(MIN_TOP_1);
    expect(rate('top3')).toBeGreaterThanOrEqual(MIN_TOP_3);
  });

  it.each(negatives.map((c) => [c.situation]))('returns no offer for an off-topic situation: %s', (situation) => {
    expect(searchOffers(catalog, situation)).toEqual([]);
  });
});
