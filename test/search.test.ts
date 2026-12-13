import { describe, expect, it } from 'vitest';
import { searchOffers, tokenize } from '../src/search';
import { catalog } from './helpers';

const top = (situation: string, n = 3) =>
  searchOffers(catalog, situation)
    .slice(0, n)
    .map((o) => o.slug);

describe('tokenize', () => {
  it('folds case and accents, drops stop words and short words, stems plurals', () => {
    expect(tokenize('Les Réponses de nos agents sont LENTES')).toEqual(['repons', 'agent', 'lent']);
  });
});

describe('searchOffers', () => {
  it.each([
    ['Our RAG assistant cites the wrong page of the manual and customers complain', 'agent-rag-audit'],
    ['Notre agent hallucine en production', 'agent-rag-audit'],
    ['We need to protect our agent against prompt injection and data leaks', 'guardrails-review'],
    ['Which model should we use for our support chatbot?', 'model-selection-report'],
    ['Investors want a technical due diligence of our AI stack before the series A', 'architecture-review'],
    ['We want our developers to use coding agents properly with a shared standard', 'ai-dev-standard'],
    ['expose our API to AI assistants via MCP', 'mcp-server'],
  ])('ranks the expected offer first for "%s"', (situation, expected) => {
    expect(top(situation, 1)).toEqual([expected]);
  });

  it.each([
    ['Our LLM bill doubled this quarter and responses are slow', 'cost-latency-audit'],
    ['Notre facture OpenAI explose et les réponses sont lentes', 'cost-latency-audit'],
    ['We want to know if an AI agent could automate our invoice processing, is it feasible?', 'feasibility-spike'],
    ['We have a churn prediction model whose accuracy dropped', 'model-audit'],
  ])('keeps the expected offer in the top three for "%s"', (situation, expected) => {
    expect(top(situation)).toContain(expected);
  });

  it('returns nothing for an unrelated situation', () => {
    expect(searchOffers(catalog, 'banana pancake recipe')).toEqual([]);
    expect(searchOffers(catalog, '')).toEqual([]);
  });

  it('respects the limit', () => {
    expect(searchOffers(catalog, 'agent llm rag model cost', 2)).toHaveLength(2);
  });

  it('stays fast on the longest input', () => {
    const situation = 'agent '.repeat(400);
    const started = performance.now();
    searchOffers(catalog, situation);
    expect(performance.now() - started).toBeLessThan(200);
  });
});
