/**
 * The tools exposed to the client's assistant. Definitions are static (they never depend on the catalogue), so
 * `tools/list` is deterministic and cacheable; only the calls read the catalogue.
 */
import { briefTemplate, checkBrief, HOW_TO_FILL, MAX_BRIEF_LENGTH } from './brief';
import { CatalogError, type Catalog, type Offer, type Step } from './catalog';
import { searchOffers } from './search';
import { CONTACT, offerUrl, pricingUrl, SITE } from './site';

export const MAX_SITUATION_LENGTH = 2_000;

// --- Output shapes --------------------------------------------------------------------------------------------------

// Answers are in English: the client's assistant talks to its user in their own language. Each offer also links to
// its French page, for a French-speaking user.
const HOW_TO_START: Record<Step, (o: Offer) => string> = {
  // TODO: point to the order button once the site shows the payment links.
  diagnostic: (o) =>
    `Ordered directly, paid upfront, no call needed: see its page (${offerUrl(o, 'en')}) or write to ${CONTACT}. It starts as soon as the access above is open.`,
  build: () =>
    `Send a brief to ${CONTACT} (the prepare-brief prompt helps write it). The scope is agreed in writing before any payment.`,
  continuity: () => `Write to ${CONTACT}. Billed monthly, can be paused.`,
};

const STEP_LABEL: Record<Step, string> = {
  diagnostic: 'diagnostic (fixed scope, paid upfront)',
  build: 'build (scoped in writing before payment)',
  continuity: 'monthly continuity (pausable)',
};

function summarize(catalog: Catalog, o: Offer) {
  const line = catalog.lines.find((l) => l.slug === o.line);
  return {
    slug: o.slug,
    name: o.name.en,
    line: line?.name.en ?? o.line,
    step: STEP_LABEL[o.step],
    price: o.price.en,
    delivery: o.delay.en,
    summary: o.summary.en,
    for: o.for.en,
    url: offerUrl(o, 'en'),
    url_fr: offerUrl(o, 'fr'),
  };
}

function detail(catalog: Catalog, o: Offer) {
  return {
    ...summarize(catalog, o),
    deliverables: o.get.en,
    acceptance_criteria: o.acceptance.en,
    access_needed: o.access.en,
    how_to_start: HOW_TO_START[o.step](o),
    ...(o.notReady.en && { if_not_ready: o.notReady.en }),
    ...(o.priceDrivers.en && { price_depends_on: o.priceDrivers.en }),
    ...(o.payment && { payment: o.payment.en }),
    ...(o.step === 'diagnostic' && { credit: 'Credited against a build ordered within 30 days.' }),
  };
}

// --- JSON schemas ---------------------------------------------------------------------------------------------------

const str = { type: 'string' } as const;
const strList = { type: 'array', items: str } as const;

const OFFER_SUMMARY_PROPS = {
  slug: str,
  name: str,
  line: str,
  step: str,
  price: str,
  delivery: str,
  summary: str,
  for: str,
  url: str,
  url_fr: str,
} as const;
const OFFER_SUMMARY = {
  type: 'object',
  properties: OFFER_SUMMARY_PROPS,
  required: Object.keys(OFFER_SUMMARY_PROPS),
} as const;

const OFFER_DETAIL = {
  type: 'object',
  properties: {
    ...OFFER_SUMMARY_PROPS,
    deliverables: strList,
    acceptance_criteria: strList,
    access_needed: str,
    how_to_start: str,
    if_not_ready: str,
    price_depends_on: str,
    payment: str,
    credit: str,
  },
  required: [
    ...Object.keys(OFFER_SUMMARY_PROPS),
    'deliverables',
    'acceptance_criteria',
    'access_needed',
    'how_to_start',
  ],
} as const;

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } as const;

export const TOOLS = [
  {
    name: 'search_offers',
    title: 'Find the right offer',
    description:
      'Find the Zebrary offers that fit a situation described in plain words (English or French). Returns up to five offers with price, delivery time and page URL, best match first, or an empty list with a note when no offer in the catalogue matches.',
    inputSchema: {
      type: 'object',
      properties: {
        situation: {
          type: 'string',
          maxLength: MAX_SITUATION_LENGTH,
          description: 'The problem or project, in a few sentences.',
        },
      },
      required: ['situation'],
    },
    outputSchema: {
      type: 'object',
      properties: { offers: { type: 'array', items: OFFER_SUMMARY }, note: str },
      required: ['offers', 'note'],
    },
    annotations: READ_ONLY,
  },
  {
    name: 'get_offer',
    title: 'Offer details',
    description:
      'Full public details of one offer: deliverables, acceptance criteria, access needed, price, delivery time, payment terms and how to start. When the user lacks what the offer needs, if_not_ready says where to start instead. Slugs come from search_offers or list_offers.',
    inputSchema: {
      type: 'object',
      properties: { slug: { type: 'string', description: 'The offer slug, e.g. cost-latency-audit.' } },
      required: ['slug'],
    },
    outputSchema: OFFER_DETAIL,
    annotations: READ_ONLY,
  },
  {
    name: 'list_offers',
    title: 'Whole catalogue',
    description: 'Every offer, grouped by line, with price and delivery time.',
    inputSchema: { type: 'object', properties: {} },
    outputSchema: {
      type: 'object',
      properties: {
        pricing: str,
        lines: {
          type: 'array',
          items: {
            type: 'object',
            properties: { name: str, tagline: str, offers: { type: 'array', items: OFFER_SUMMARY } },
            required: ['name', 'tagline', 'offers'],
          },
        },
      },
      required: ['pricing', 'lines'],
    },
    annotations: READ_ONLY,
  },
  {
    name: 'get_brief_template',
    title: 'Brief template',
    description:
      'The Markdown template of a project brief, with a hint for each section and how to fill it in. Call it before writing a brief.',
    inputSchema: { type: 'object', properties: {} },
    outputSchema: {
      type: 'object',
      properties: { how_to_fill: strList, template: str },
      required: ['how_to_fill', 'template'],
    },
    annotations: READ_ONLY,
  },
  {
    name: 'validate_brief',
    title: 'Check a brief',
    description:
      'Check a brief before it is emailed: missing sections, secrets that must be removed, and whether a diagnostic would be the better start. Nothing is stored or sent.',
    inputSchema: {
      type: 'object',
      properties: {
        brief: {
          type: 'string',
          maxLength: MAX_BRIEF_LENGTH,
          description: 'The brief, in Markdown, following the template.',
        },
      },
      required: ['brief'],
    },
    outputSchema: {
      type: 'object',
      properties: { ready: { type: 'boolean' }, issues: strList, suggestions: strList, next: str },
      required: ['ready', 'issues', 'suggestions', 'next'],
    },
    annotations: READ_ONLY,
  },
] as const;

export type ToolName = (typeof TOOLS)[number]['name'];

// --- Calls ----------------------------------------------------------------------------------------------------------

export interface ToolResult {
  content: { type: 'text'; text: string }[];
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
}

/** Thrown for a tool name the server does not know: a protocol error, not a tool failure. */
export class UnknownToolError extends Error {
  override name = 'UnknownToolError';
}

function success(structured: Record<string, unknown>, text?: string): ToolResult {
  return {
    content: [{ type: 'text', text: text ?? JSON.stringify(structured, null, 2) }],
    structuredContent: structured,
  };
}

const failure = (message: string): ToolResult => ({ content: [{ type: 'text', text: message }], isError: true });

/**
 * Runs a tool. Bad arguments and an unreachable catalogue come back as tool errors (`isError`), which the client's
 * assistant can read and act on; an unknown tool throws {@link UnknownToolError}.
 */
export async function callTool(
  name: string,
  args: Record<string, unknown>,
  loadCatalog: () => Promise<Catalog>,
): Promise<ToolResult> {
  const withCatalog = async (run: (catalog: Catalog) => ToolResult): Promise<ToolResult> => {
    let catalog: Catalog;
    try {
      catalog = await loadCatalog();
    } catch (error) {
      if (error instanceof CatalogError) {
        console.error(JSON.stringify({ event: 'catalog_unavailable', message: error.message }));
        return failure(`The catalogue is temporarily unavailable. Browse ${SITE} or write to ${CONTACT}.`);
      }
      throw error;
    }
    return run(catalog);
  };

  switch (name as ToolName) {
    case 'search_offers': {
      if (typeof args.situation !== 'string' || !args.situation.trim()) return failure('situation is required.');
      const situation = args.situation.slice(0, MAX_SITUATION_LENGTH);
      return withCatalog((catalog) => {
        const offers = searchOffers(catalog, situation).map((o) => summarize(catalog, o));
        const note = offers.length
          ? 'Best match first. Call get_offer for deliverables and acceptance criteria.'
          : 'No offer in the Zebrary catalogue matches this situation. list_offers returns the whole catalogue.';
        return success({ offers, note });
      });
    }
    case 'get_offer': {
      const slug = typeof args.slug === 'string' ? args.slug.trim().toLowerCase() : '';
      if (!slug) return failure('slug is required.');
      return withCatalog((catalog) => {
        const offer = catalog.offers.find((o) => o.slug === slug);
        return offer
          ? success(detail(catalog, offer))
          : failure(`Unknown offer "${slug.slice(0, 80)}". Call search_offers or list_offers for valid slugs.`);
      });
    }
    case 'list_offers':
      return withCatalog((catalog) =>
        success({
          pricing: pricingUrl('en'),
          lines: catalog.lines.map((l) => ({
            name: l.name.en,
            tagline: l.tagline.en,
            offers: l.offers.flatMap((s) => {
              const o = catalog.offers.find((x) => x.slug === s);
              return o ? [summarize(catalog, o)] : [];
            }),
          })),
        }),
      );
    case 'get_brief_template': {
      const template = briefTemplate();
      // Plain text reads better for the assistant than its JSON-escaped form.
      const text = ['How to fill it:', ...HOW_TO_FILL.map((line) => `- ${line}`), '', template].join('\n');
      return success({ how_to_fill: HOW_TO_FILL, template }, text);
    }
    case 'validate_brief': {
      if (typeof args.brief !== 'string' || !args.brief.trim()) return failure('brief is required.');
      if (args.brief.length > MAX_BRIEF_LENGTH) {
        return failure(`The brief is too long (${MAX_BRIEF_LENGTH.toLocaleString('en')} characters at most).`);
      }
      return success({ ...checkBrief(args.brief) });
    }
    default:
      throw new UnknownToolError(name);
  }
}
