import { readFileSync } from 'fs';
import { join } from 'path';

/**
 * CI parity gate between the source locale (`en.json`) and its translations.
 *
 * Every key must exist in both files and every string must use the same set of
 * ICU interpolation placeholders, otherwise a translated message either renders
 * a raw key or drops/invents a runtime value.
 */

type Messages = { [key: string]: string | Messages };

const MESSAGES_DIR = join(__dirname, '..', '..', 'messages');
const SOURCE_LOCALE = 'en';
const TRANSLATED_LOCALES = ['es'];

function loadMessages(locale: string): Messages {
  return JSON.parse(readFileSync(join(MESSAGES_DIR, `${locale}.json`), 'utf8')) as Messages;
}

/** Flattens nested messages into `dotted.key -> string` entries. */
function flattenMessages(messages: Messages, prefix = ''): Map<string, string> {
  const flat = new Map<string, string>();
  for (const [key, value] of Object.entries(messages)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value !== null && typeof value === 'object') {
      for (const [nestedKey, nestedValue] of flattenMessages(value, path)) {
        flat.set(nestedKey, nestedValue);
      }
    } else {
      flat.set(path, String(value));
    }
  }
  return flat;
}

/**
 * Extracts the top-level ICU argument names used by a message, e.g.
 * `"{count, plural, one {# item} other {# items}}"` -> `["count"]` and
 * `"Hello {name}"` -> `["name"]`. Nested plural/select branches are skipped so
 * translated branch text does not count as a placeholder.
 */
function extractPlaceholders(message: string): string[] {
  const names = new Set<string>();
  let depth = 0;
  for (let index = 0; index < message.length; index += 1) {
    const char = message[index];
    if (char === '{') {
      if (depth === 0) {
        const match = /^\{\s*([A-Za-z_][\w]*)/.exec(message.slice(index));
        if (match) names.add(match[1]);
      }
      depth += 1;
    } else if (char === '}') {
      depth = Math.max(0, depth - 1);
    }
  }
  return [...names].sort();
}

describe('locale message helpers', () => {
  it('flattens nested keys', () => {
    expect([...flattenMessages({ a: { b: 'x', c: { d: 'y' } }, e: 'z' }).keys()]).toEqual([
      'a.b',
      'a.c.d',
      'e',
    ]);
  });

  it('extracts simple and ICU plural placeholders', () => {
    expect(extractPlaceholders('Hello {name}, you have {count}')).toEqual(['count', 'name']);
    expect(extractPlaceholders('{count, plural, one {# item} other {# items}}')).toEqual(['count']);
    expect(extractPlaceholders('No placeholders')).toEqual([]);
  });
});

describe.each(TRANSLATED_LOCALES)('locale parity: %s.json vs en.json', (locale) => {
  const source = flattenMessages(loadMessages(SOURCE_LOCALE));
  const translated = flattenMessages(loadMessages(locale));

  it('has no keys missing from the translation', () => {
    const missing = [...source.keys()].filter((key) => !translated.has(key));
    expect(missing).toEqual([]);
  });

  it('has no keys that do not exist in the source locale', () => {
    const extra = [...translated.keys()].filter((key) => !source.has(key));
    expect(extra).toEqual([]);
  });

  it('uses the same interpolation placeholders for every key', () => {
    const mismatches: string[] = [];
    for (const [key, sourceMessage] of source) {
      const translatedMessage = translated.get(key);
      if (translatedMessage === undefined) continue;
      const expected = extractPlaceholders(sourceMessage);
      const actual = extractPlaceholders(translatedMessage);
      if (JSON.stringify(expected) !== JSON.stringify(actual)) {
        mismatches.push(
          `${key}: en ${JSON.stringify(expected)} vs ${locale} ${JSON.stringify(actual)}`,
        );
      }
    }
    expect(mismatches).toEqual([]);
  });
});
