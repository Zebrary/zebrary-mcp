/**
 * Offer search over a situation described in plain words, in English or French.
 *
 * A small, dependency-free ranker: words are folded (case, accents), stemmed crudely and weighted by how rare they are
 * in the catalogue (IDF), with more weight on titles than on summaries and deliverables. A few buyer words that never
 * appear in the catalogue ("hallucinate", "invoice", "slow") are expanded to words that do. Home-page problems that
 * match the query lend weight to their line, and diagnostics get a slight nudge since they are the natural first step.
 */
import type { Catalog, Offer } from './catalog';

const STOP_WORDS = new Set(
  (
    'a an and are as at be but by for from has have i in is it its of on or our that the their this to we with you ' +
    'your can how what do does le la les un une des de du et en est pour par sur dans nous notre nos vous votre vos ' +
    'qui que avec au aux ce cette se sont pas plus'
  ).split(' '),
);

const SYNONYMS: Record<string, string[]> = {
  hallucinat: ['failure', 'wrong', 'defaillance', 'erreur'],
  halluc: ['failure', 'wrong', 'erreur'],
  wrong: ['failure'],
  cite: ['citation', 'source'],
  bill: ['cost'],
  expensive: ['cost'],
  facture: ['cout'],
  cher: ['cout'],
  slow: ['latency'],
  lent: ['latence'],
  lenteur: ['latence'],
  trust: ['audit'],
  confiance: ['audit'],
  chatbot: ['assistant', 'agent'],
  openai: ['llm', 'model'],
  gpt: ['llm', 'model'],
  gemini: ['llm', 'model'],
  extract: ['extraction', 'document'],
  pdf: ['document', 'extraction'],
  scan: ['document', 'ocr'],
  which: ['choosing', 'selection'],
  choose: ['choosing', 'selection'],
  choisir: ['choisir', 'comparatif'],
  possible: ['feasibility', 'faisabilite'],
  feasible: ['feasibility'],
  faisable: ['faisabilite'],
  investor: ['investor', 'diligence'],
  investisseur: ['investisseur', 'diligence'],
  scale: ['scaling'],
};

const FIELD_WEIGHT = { title: 3, summary: 2, rest: 1 } as const;
const LINE_BOOST = 0.5;
const DIAGNOSTIC_NUDGE = 0.3;
const MIN_SCORE = 2;

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w))
    .map((w) => w.replace(/(ies|es|s)$/, ''));
}

const termSet = (text: string) => new Set(tokenize(text));

interface Document {
  offer: Offer;
  title: Set<string>;
  summary: Set<string>;
  rest: Set<string>;
}

interface Index {
  docs: Document[];
  idf: (term: string) => number;
  problems: { terms: Set<string>; line: string }[];
}

const indexes = new WeakMap<Catalog, Index>();

function buildIndex(catalog: Catalog): Index {
  const lineOf = new Map(catalog.lines.map((l) => [l.slug, l]));
  const docs = catalog.offers.map((o): Document => {
    const line = lineOf.get(o.line);
    return {
      offer: o,
      title: termSet(`${o.name.en} ${o.name.fr} ${o.searchTitle.en} ${o.searchTitle.fr}`),
      summary: termSet(`${o.summary.en} ${o.summary.fr} ${o.for.en} ${o.for.fr}`),
      rest: termSet(
        [...o.get.en, ...o.get.fr, ...o.domains.map((d) => d.replace(/-/g, ' ')), line?.tagline.en, line?.tagline.fr]
          .filter(Boolean)
          .join(' '),
      ),
    };
  });
  const df = new Map<string, number>();
  for (const d of docs) {
    for (const t of new Set([...d.title, ...d.summary, ...d.rest])) df.set(t, (df.get(t) ?? 0) + 1);
  }
  const idf = (t: string) => Math.log((docs.length + 1) / ((df.get(t) ?? 0) + 0.5));
  const problems = catalog.problems.map((p) => ({ terms: termSet(`${p.text.en} ${p.text.fr}`), line: p.line }));
  return { docs, idf, problems };
}

function expand(situation: string): Set<string> {
  const terms = new Set(tokenize(situation));
  for (const t of [...terms]) {
    for (const [prefix, alternatives] of Object.entries(SYNONYMS)) {
      if (t.startsWith(prefix)) for (const a of alternatives) for (const s of tokenize(a)) terms.add(s);
    }
  }
  return terms;
}

/** Offers that fit the situation, best first, at most `limit`. Empty when nothing matches clearly. */
export function searchOffers(catalog: Catalog, situation: string, limit = 5): Offer[] {
  let index = indexes.get(catalog);
  if (!index) {
    index = buildIndex(catalog);
    indexes.set(catalog, index);
  }
  const { docs, idf, problems } = index;
  const query = expand(situation);

  const lineBoost = new Map<string, number>();
  for (const p of problems) {
    let hit = 0;
    for (const t of query) if (p.terms.has(t)) hit += idf(t);
    if (hit) lineBoost.set(p.line, (lineBoost.get(p.line) ?? 0) + hit * LINE_BOOST);
  }

  return docs
    .map((d) => {
      let score = 0;
      for (const t of query) {
        const weight =
          FIELD_WEIGHT.title * Number(d.title.has(t)) +
          FIELD_WEIGHT.summary * Number(d.summary.has(t)) +
          FIELD_WEIGHT.rest * Number(d.rest.has(t));
        score += weight * idf(t);
      }
      score += (lineBoost.get(d.offer.line) ?? 0) + (d.offer.step === 'diagnostic' ? DIAGNOSTIC_NUDGE : 0);
      return { offer: d.offer, score };
    })
    .filter((s) => s.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.offer);
}
