/** The `prepare-brief` prompt: the guided path from a situation to a brief ready to email. */
import { CONTACT } from './site';

export const MAX_PROMPT_SITUATION_LENGTH = 1_000;

export const PROMPTS = [
  {
    name: 'prepare-brief',
    title: 'Prepare a project brief for Zebrary',
    description: 'Guides your assistant to find the right offer and write a project brief to email to the studio.',
    arguments: [
      { name: 'situation', description: 'Your problem or project, in a few words (optional).', required: false },
    ],
  },
] as const;

export class UnknownPromptError extends Error {
  override name = 'UnknownPromptError';
}

function text(situation?: string): string {
  return `Help me prepare a project brief for Zebrary, an applied AI studio.
${situation ? `My situation: ${situation}\n` : ''}
1. Call search_offers with my situation, then get_offer on the best matches. Tell me which offer fits and why, with its price, delivery time and how to start. If nothing fits clearly, say so.
2. Call get_brief_template and fill it in with me, following how_to_fill: start from what you already know or can see of my project, and ask me only for what is missing.
3. Never include credentials, API keys, passwords, tokens or personal data in the brief. Access is shared after kickoff, never in the brief.
4. Call validate_brief and fix what it reports.
5. Give me the final brief and remind me to email it to ${CONTACT}.
Talk to me in my language. The brief describes the situation and the need; the studio proposes its approach after reading it.`;
}

export function getPrompt(name: string, args: Record<string, unknown>) {
  const prompt = PROMPTS.find((p) => p.name === name);
  if (!prompt) throw new UnknownPromptError(name);
  const situation =
    typeof args.situation === 'string' && args.situation.trim()
      ? args.situation.trim().slice(0, MAX_PROMPT_SITUATION_LENGTH)
      : undefined;
  return {
    description: prompt.description,
    messages: [{ role: 'user' as const, content: { type: 'text' as const, text: text(situation) } }],
  };
}
