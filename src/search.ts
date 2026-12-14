/**
 * Offer search over a situation described in plain words, in English or French.
 *
 * A small, dependency-free ranker. Words are folded (case, accents), stemmed crudely and weighted by how rare they are
 * in the catalogue (IDF). A query word also matches catalogue words that share its stem ("coûte" and "coût",
 * "corrigé" and "corriger"), in both languages. Who an offer is for and its title weigh most, then its summary, then
 * its deliverables. Generic words ("know", "want", "avant") carry no weight, so a rare but empty word cannot
 * decide the ranking. The kind of request picks the step: understanding a problem points to a diagnostic, getting it
 * fixed or built to a build, keeping a result over time to a continuity offer. Home-page problems that match the
 * query lend weight to their line. Below a minimum score, nothing is returned rather than five weak guesses.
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
  hallucinat: ['failure', 'wrong', 'defaillance', 'erreur', 'rag'],
  halluc: ['failure', 'wrong', 'erreur', 'rag'],
  wrong: ['failure'],
  faux: ['failure', 'erreur'],
  fausse: ['failure', 'erreur'],
  cite: ['citation', 'source'],
  bill: ['cost'],
  expensive: ['cost'],
  facture: ['cout'],
  cher: ['cout'],
  argent: ['cout'],
  money: ['cost'],
  slow: ['latency'],
  lent: ['latence'],
  lenteur: ['latence'],
  trust: ['audit'],
  confiance: ['audit'],
  fiable: ['audit', 'confiance'],
  reliable: ['audit', 'trust'],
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
  hesit: ['choosing', 'choisir'],
  possible: ['feasibility', 'faisabilite'],
  feasible: ['feasibility'],
  faisable: ['faisabilite'],
  investor: ['investor', 'diligence'],
  investisseur: ['investisseur', 'diligence'],
  racheter: ['acquire', 'acquerir'],
  acquisition: ['acquire'],
  scale: ['scaling'],
  prod: ['production'],
  casser: ['breaking'],
  break: ['breaking'],
};

/**
 * Words that say nothing about the problem: verbs of wanting and knowing, time words, fillers. Rare in the catalogue,
 * they would otherwise weigh as much as its most specific terms.
 */
const GENERIC = new Set(
  (
    'want wants need needs know knowing like make get getting use using used work help look find thing things way ' +
    'team teams company already still also every each before after where why whether just only very much more less ' +
    'one some any going able sure would could should will they them not idea actually year years via' +
    ' veut veulent voulon vouloir voudrion faut besoin savoir sait avant apres tout tous toute chaque quoi comment ' +
    'encore deja fait faire peut peuvent pouvoir decider decide quelqu cherche chercher personne aider aide air ' +
    'depui chose choses moment cas aussi bien marche croit'
  )
    .split(/\s+/)
    .flatMap((w) => tokenize(w)),
);

/** Cues of the step the user is at, matched on word starts. */
const STEP_CUES: Record<Offer['step'], string[]> = {
  diagnostic: [
    'why',
    'where',
    'understand',
    'know',
    'assess',
    'evaluat',
    'whether',
    'pourquoi',
    'comprend',
    'savoir',
    'evaluer',
    'hesit',
    'choos',
    'choisi',
    'trust',
    'fiable',
    'confian',
    'feasib',
    'faisab',
    'tell',
    'tirer',
    'decid',
  ],
  build: ['fix', 'build', 'built', 'implement', 'ship', 'corrig', 'construi', 'modifi', 'change', 'prototyp', 'livr'],
  continuity: [
    'stay',
    'keep',
    'maintain',
    'monitor',
    'drift',
    'retrain',
    'monthly',
    'ongoing',
    'quarter',
    'reste',
    'maint',
    'surveil',
    'derive',
    'reentrain',
    'mensuel',
    'trimestr',
  ],
};

const FIELD_WEIGHT = { for: 3, summary: 2, title: 3, rest: 1 } as const;
const LINE_BOOST = 0.3;
const STEP_BOOST = 1.5;
const DIAGNOSTIC_NUDGE = 0.3;
const COVERAGE_EXPONENT = 0.3;
const MIN_SCORE = 4;

/**
 * Every offer is about AI, machine learning or data: a situation with none of these words (payroll, a website
 * redesign) gets no offer, whatever words it shares with the catalogue by chance. Matched on word starts, on the raw
 * words so that "AI" and "IA" count.
 */
const DOMAIN_CUES = [
  'ai',
  'ia',
  'ml',
  'llm',
  'gpt',
  'chatgpt',
  'openai',
  'claude',
  'mistral',
  'gemini',
  'llama',
  'model',
  'modele',
  'agent',
  'rag',
  'chatbot',
  'assistant',
  'prompt',
  'data',
  'donnee',
  'dataset',
  'machine',
  'learning',
  'apprentissage',
  'predict',
  'predic',
  'forecast',
  'previs',
  'classif',
  'vision',
  'mcp',
  'embedding',
  'neural',
  'deep',
  'automat',
  'eval',
  'hallucin',
  'inference',
  'token',
  'cursor',
  'copilot',
  'codex',
  'intelligence',
  'algorithm',
  'algorithme',
];
const isAboutAi = (situation: string) =>
  situation
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .split(/[^a-z0-9]+/)
    .some((w) => DOMAIN_CUES.some((cue) => (cue.length <= 3 ? w === cue || w === `${cue}s` : w.startsWith(cue))));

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

type Field = keyof typeof FIELD_WEIGHT;

interface Document {
  offer: Offer;
  fields: Record<Field, Set<string>>;
}

interface Index {
  docs: Document[];
  vocabulary: string[];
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
      fields: {
        for: termSet(`${o.for.en} ${o.for.fr}`),
        summary: termSet(`${o.summary.en} ${o.summary.fr}`),
        title: termSet(`${o.name.en} ${o.name.fr} ${o.searchTitle.en} ${o.searchTitle.fr}`),
        rest: termSet(
          [...o.get.en, ...o.get.fr, ...o.domains.map((d) => d.replace(/-/g, ' ')), line?.tagline.en, line?.tagline.fr]
            .filter(Boolean)
            .join(' '),
        ),
      },
    };
  });
  const df = new Map<string, number>();
  for (const d of docs) {
    for (const t of new Set(Object.values(d.fields).flatMap((f) => [...f]))) df.set(t, (df.get(t) ?? 0) + 1);
  }
  const idf = (t: string) => Math.log((docs.length + 1) / ((df.get(t) ?? 0) + 0.5));
  const problems = catalog.problems.map((p) => ({ terms: termSet(`${p.text.en} ${p.text.fr}`), line: p.line }));
  return { docs, vocabulary: [...df.keys()], idf, problems };
}

/** Same stem: one word starts with the other, both at least four letters, at most two letters apart. */
function sameStem(a: string, b: string): boolean {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= 4 && long.length - short.length <= 2 && long.startsWith(short);
}

/** The situation's meaningful words, plus the catalogue words their synonyms point to. */
function expand(words: string[]): Set<string> {
  const terms = new Set(words.filter((w) => !GENERIC.has(w)));
  for (const t of [...terms]) {
    for (const [prefix, alternatives] of Object.entries(SYNONYMS)) {
      if (t.startsWith(prefix)) for (const a of alternatives) for (const syn of tokenize(a)) terms.add(syn);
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
  const { docs, vocabulary, idf, problems } = index;
  const aboutAi = isAboutAi(situation);
  const words = tokenize(situation);
  // Each query word stands for the catalogue words that share its stem.
  const matches = [...expand(words)].map((q) => vocabulary.filter((t) => sameStem(q, t)));

  const lineBoost = new Map<string, number>();
  for (const p of problems) {
    let hit = 0;
    for (const terms of matches) {
      hit += Math.max(0, ...terms.filter((t) => p.terms.has(t)).map(idf));
    }
    if (hit) lineBoost.set(p.line, (lineBoost.get(p.line) ?? 0) + hit * LINE_BOOST);
  }

  const steps = new Set(
    (Object.keys(STEP_CUES) as Offer['step'][]).filter((step) =>
      STEP_CUES[step].some((cue) => words.some((w) => w.startsWith(cue))),
    ),
  );

  return docs
    .map((d) => {
      let score = 0;
      // A catalogue word counts once, even when several query words (or a word and its synonym) point to it.
      const used = new Set<string>();
      let matched = 0;
      for (const terms of matches) {
        let best = 0;
        let bestTerm = '';
        for (const t of terms) {
          if (used.has(t)) continue;
          let field = 0;
          for (const f of Object.keys(FIELD_WEIGHT) as Field[]) if (d.fields[f].has(t)) field += FIELD_WEIGHT[f];
          const value = field * idf(t);
          if (value > best) {
            best = value;
            bestTerm = t;
          }
        }
        if (best) {
          used.add(bestTerm);
          score += best;
          matched += 1;
        }
      }
      // Off-topic situations need two shared words: one is a coincidence ("accounts", "site").
      if (score === 0 || (!aboutAi && matched < 2)) return { offer: d.offer, score: 0 };
      // Coverage: an offer that answers more of the situation's words beats one that answers a few very well.
      score *= (matched / matches.length) ** COVERAGE_EXPONENT;
      score += lineBoost.get(d.offer.line) ?? 0;
      if (steps.has(d.offer.step)) score += STEP_BOOST;
      if (d.offer.step === 'diagnostic') score += DIAGNOSTIC_NUDGE;
      return { offer: d.offer, score };
    })
    .filter((s) => s.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.offer);
}
