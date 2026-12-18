/**
 * The project brief: its template, and the checks run before a prospect emails it.
 *
 * The template is in English; the assistant writes the brief in its user's language, so headings are also recognised
 * in French. Checks run here, on the server, so they hold whatever the client's assistant does: a brief that carries
 * a secret is never reported as ready.
 */
import { CONTACT } from './site';

interface Section {
  key: string;
  title: string;
  /** Heading accepted when the brief is written in French. */
  titleFr: string;
  hint: string;
}

export const SECTIONS: readonly Section[] = [
  {
    key: 'context',
    title: 'Context',
    titleFr: 'Contexte',
    hint: 'Your company, product and team, in two or three sentences.',
  },
  {
    key: 'system',
    title: 'Current system',
    titleFr: 'Système actuel',
    hint: 'What exists today (or "nothing yet"): models, data sources, users, volume.',
  },
  {
    key: 'problem',
    title: 'Problem',
    titleFr: 'Problème',
    hint: 'What goes wrong or what you want to achieve, with concrete examples.',
  },
  {
    key: 'measures',
    title: 'What you measure today',
    titleFr: 'Ce que vous mesurez aujourd’hui',
    hint: 'Numbers you already track (quality, cost, latency, usage), or "none".',
  },
  {
    key: 'outcome',
    title: 'Expected outcome',
    titleFr: 'Résultat attendu',
    hint: 'What would make this engagement a success, ideally as a number.',
  },
  {
    key: 'constraints',
    title: 'Constraints',
    titleFr: 'Contraintes',
    hint: 'Data sensitivity, hosting, compliance, tools you must or must not use.',
  },
  {
    key: 'access',
    title: 'Access you can give',
    titleFr: 'Accès possibles',
    hint: 'Traces, logs, exports, test endpoint, repository (no credentials here).',
  },
  {
    key: 'timing',
    title: 'Timing',
    titleFr: 'Calendrier',
    hint: 'When you would like to start, and any deadline.',
  },
  {
    key: 'offer',
    title: 'Offer considered',
    titleFr: 'Offre envisagée',
    hint: 'The offer that seems to fit (slug or name), or "not sure".',
  },
];

export const MAX_BRIEF_LENGTH = 20_000;
/** Below this length, the problem section is too thin to scope anything. */
const MIN_PROBLEM_LENGTH = 60;

/**
 * How the assistant should fill the brief. Sent with the template, which every assistant reads (the prepare-brief
 * prompt only reaches users who pick it).
 */
export const HOW_TO_FILL: readonly string[] = [
  'Fill in what you already know: what the user told you, and what you can see of their project if you have access to it (repository, documentation, metrics). In a plain chat without that access, ask.',
  'Ask only for what is still missing, a few questions at a time. Approximate answers are fine.',
  `Write the brief in the user's language, English or French; the studio reads both. Keep the section headings in English, or use their French titles: ${SECTIONS.map((s) => s.titleFr).join(', ')}.`,
  'Never include credentials, keys, passwords or personal data: access is shared after kickoff, never in the brief.',
  'Check the brief with validate_brief, then hand it to the user: they send it themselves.',
];

export function briefTemplate(): string {
  return [
    '# Project brief for Zebrary',
    '',
    ...SECTIONS.flatMap((s) => [`## ${s.title}`, `<!-- ${s.hint} -->`, '']),
  ].join('\n');
}

/** Patterns of credentials that must never travel in a brief. Named so the prospect knows what to remove. */
export const SECRET_PATTERNS: readonly (readonly [string, RegExp])[] = [
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['AWS access key', /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ['API key', /\b(?:sk|pk|rk)[-_](?:live|test|proj|ant)?[-_]?[A-Za-z0-9_-]{16,}/],
  ['GitHub token', /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/],
  ['Slack token', /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ['Google API key', /\bAIza[0-9A-Za-z_-]{30,}/],
  ['JSON web token', /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ['password', /\b(?:password|passwd|pwd|mot de passe)\s*[:=]\s*\S+/i],
  ['connection string with credentials', /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/]+:[^\s@/]+@/i],
];

export function findSecrets(text: string): string[] {
  return SECRET_PATTERNS.filter(([, re]) => re.test(text)).map(([name]) => name);
}

/** Heading comparison ignores case, accents, apostrophe style, punctuation and spacing. */
function normalizeHeading(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * HTML comments removed until none is left, an unclosed one included: one pass over `<!<!-- -->-- x -->` would leave
 * a comment behind.
 */
function stripComments(text: string): string {
  let previous: string;
  let current = text;
  do {
    previous = current;
    current = current.replace(/<!--[\s\S]*?(?:-->|$)/g, '');
  } while (current !== previous);
  return current;
}

/** Section bodies by normalized heading (levels 1 to 3), comments removed. The first occurrence of a heading wins. */
function sections(text: string): Map<string, string> {
  const found = new Map<string, string>();
  const headings = [...text.matchAll(/^#{1,3}[ \t]+(.+?)[ \t]*$/gm)];
  headings.forEach((h, i) => {
    const key = normalizeHeading(h[1] ?? '');
    if (found.has(key)) return;
    const end = headings[i + 1]?.index ?? text.length;
    found.set(key, stripComments(text.slice(h.index + h[0].length, end)).trim());
  });
  return found;
}

export interface BriefCheck {
  ready: boolean;
  issues: string[];
  suggestions: string[];
  next: string;
}

export function checkBrief(text: string): BriefCheck {
  const issues: string[] = [];
  const suggestions: string[] = [];

  const secrets = findSecrets(text);
  if (secrets.length) {
    issues.push(
      `Remove every secret before sending (found: ${secrets.join(', ')}). Access is shared after kickoff, never in the brief.`,
    );
  }

  const found = sections(text);
  const bodies = new Map(
    SECTIONS.map((s) => [s.key, found.get(normalizeHeading(s.title)) ?? found.get(normalizeHeading(s.titleFr))]),
  );
  const missing = SECTIONS.filter((s) => (bodies.get(s.key)?.length ?? 0) < 3);
  if (missing.length) issues.push(`Missing or empty sections: ${missing.map((s) => s.title).join(', ')}`);

  const problemLength = bodies.get('problem')?.length ?? 0;
  if (problemLength < MIN_PROBLEM_LENGTH || missing.some((s) => s.key === 'outcome')) {
    suggestions.push(
      'The problem or the expected outcome is still vague: that is what a fixed-price diagnostic is for. It is bought directly from its page and credited against a build within 30 days.',
    );
  }

  const ready = !secrets.length && !missing.length;
  return {
    ready,
    issues,
    suggestions,
    next: ready
      ? `Send the brief by email to ${CONTACT}. You get an answer within one business day.`
      : 'Fix the issues above, then check the brief again.',
  };
}
