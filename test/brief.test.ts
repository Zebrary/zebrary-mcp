import { describe, expect, it } from 'vitest';
import { briefTemplate, checkBrief, findSecrets, HOW_TO_FILL, MAX_BRIEF_LENGTH, SECTIONS } from '../src/brief';

function brief(fill: (key: string) => string, heading: 'title' | 'titleFr' = 'title'): string {
  return ['# Brief', ...SECTIONS.flatMap((s) => [`## ${s[heading]}`, fill(s.key), ''])].join('\n');
}

const PROBLEM =
  'Our support agent answers 4,000 questions a week; about one in ten cites a page that does not support the answer.';
const complete = (heading: 'title' | 'titleFr' = 'title') =>
  brief((k) => (k === 'problem' ? PROBLEM : `Details about ${k}.`), heading);

describe('briefTemplate', () => {
  it('has every section with its hint', () => {
    const template = briefTemplate();
    for (const s of SECTIONS) {
      expect(template).toContain(`## ${s.title}`);
      expect(template).toContain(s.hint);
    }
  });

  it('an untouched template is not ready', () => {
    const result = checkBrief(briefTemplate());
    expect(result.ready).toBe(false);
    expect(result.issues[0]).toMatch(/Missing or empty sections: Context/);
  });
});

describe('checkBrief', () => {
  it('accepts a complete brief and says where to send it', () => {
    const result = checkBrief(complete());
    expect(result).toMatchObject({ ready: true, issues: [], suggestions: [] });
    expect(result.next).toContain('hello@zebrary.io');
  });

  it('accepts a brief written in French', () => {
    expect(checkBrief(complete('titleFr')).ready).toBe(true);
  });

  it('recognises headings whatever the apostrophe, case, accents or level', () => {
    const text = complete('titleFr')
      .replace('Ce que vous mesurez aujourd’hui', "ce que vous MESUREZ aujourd'hui")
      .replace('## Problème', '### Probleme');
    expect(checkBrief(text).ready).toBe(true);
  });

  it('lists missing sections', () => {
    const text = brief((k) => (k === 'timing' || k === 'access' ? '' : k === 'problem' ? PROBLEM : 'Some text.'));
    const result = checkBrief(text);
    expect(result.ready).toBe(false);
    expect(result.issues).toEqual(['Missing or empty sections: Access you can give, Timing']);
  });

  it('suggests a diagnostic when the problem is thin', () => {
    const result = checkBrief(brief(() => 'Too vague.'));
    expect(result.ready).toBe(true);
    expect(result.suggestions[0]).toMatch(/diagnostic/);
  });

  it('counts a section holding only comments as empty, nested or unclosed ones included', () => {
    for (const comment of ['<!-- hint -->', '<!<!-- -->-- hint -->', '<!-- hint, never closed']) {
      const text = complete().replace('Details about timing.', comment);
      expect(checkBrief(text).issues).toEqual(['Missing or empty sections: Timing']);
    }
  });

  it('is never ready with a secret, and names what to remove', () => {
    const text = complete().replace('Details about access.', 'Use key sk-proj-abcdefghijklmnopqrstuvwx');
    const result = checkBrief(text);
    expect(result.ready).toBe(false);
    expect(result.issues[0]).toMatch(/API key/);
  });

  it('stays fast on adversarial input of the maximum length', () => {
    const inputs = [
      '#'.repeat(MAX_BRIEF_LENGTH),
      '## Problem\n' + ' '.repeat(MAX_BRIEF_LENGTH - 20),
      'a:' + '/'.repeat(MAX_BRIEF_LENGTH),
      '## Problem\n' + '<!--'.repeat(MAX_BRIEF_LENGTH / 4 - 4),
    ];
    for (const input of inputs) {
      const started = performance.now();
      checkBrief(input);
      expect(performance.now() - started).toBeLessThan(200);
    }
  });
});

describe('findSecrets', () => {
  // Fake secrets, made up for this test: none was ever valid. The Google sample is split so secret scanners do not
  // read it as a real key.
  it.each([
    ['private key', '-----BEGIN RSA PRIVATE KEY-----'],
    ['AWS access key', 'AKIAABCDEFGHIJKLMNOP'],
    ['API key', 'sk-ant-api03-abcdefghijklmnopqrstuv'],
    ['GitHub token', 'ghp_abcdefghijklmnopqrstuvwxyz0123456789'],
    ['GitHub token', 'github_pat_11ABCDEFG0abcdefghijklmnopqrstuvwxyz'],
    ['Slack token', 'xoxb-1234567890-abcdefghij'],
    ['Google API key', 'AIza' + 'SyAbcdefghijklmnopqrstuvwxyz0123456'],
    ['JSON web token', 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.abcdefghijklmnop'],
    ['password', 'password: hunter2'],
    ['password', 'mot de passe = secret123'],
    ['connection string with credentials', 'postgres://admin:s3cret@db.internal:5432/app'],
  ])('finds a %s', (name, sample) => {
    expect(findSecrets(`Some text ${sample} more text`)).toContain(name);
  });

  it('leaves ordinary briefs alone', () => {
    expect(findSecrets('We use https://api.example.com and sk-learn models; the password policy is strict.')).toEqual(
      [],
    );
  });
});

describe('HOW_TO_FILL', () => {
  it('covers both contexts, the language rule and secrets', () => {
    const text = HOW_TO_FILL.join(' ');
    expect(text).toMatch(/plain chat/);
    expect(text).toMatch(/user's language/);
    for (const s of SECTIONS) expect(text).toContain(s.titleFr);
    expect(text).toMatch(/credentials/);
  });
});
