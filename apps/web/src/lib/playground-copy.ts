/**
 * Interface copy for the API Playground (#781).
 *
 * The localized route passes the `playground` namespace of its locale's
 * messages; other callers get these English defaults, which must match
 * `messages/en.json` (checked by playground-i18n.test.tsx). Endpoint paths,
 * methods and summaries come from the provider's OpenAPI spec and are never
 * translated.
 */
export interface PlaygroundCopy {
  title: string;
  description: string;
  loadingPlayground: string;
  loadingSpec: string;
  /** Placeholders: `{provider}`, `{error}`. */
  loadFailed: string;
  retry: string;
  selectEndpoint: string;
}

export const DEFAULT_PLAYGROUND_COPY: PlaygroundCopy = {
  title: 'API Playground',
  description:
    'Explore and test the Fluxa and CrowdPay APIs interactively. Send real requests, inspect responses, and copy cURL commands.',
  loadingPlayground: 'Loading playground…',
  loadingSpec: 'Loading API specification…',
  loadFailed: 'Failed to load the {provider} API specification. {error}',
  retry: 'Retry',
  selectEndpoint: 'Select an endpoint from the sidebar to get started',
};

/** Fills `{name}` placeholders; unknown placeholders are left as written. */
export function formatPlaygroundCopy(template: string, values: Record<string, string>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => values[name] ?? match);
}

/** Merges locale messages over the defaults, so a missing key falls back to English. */
export function resolvePlaygroundCopy(messages?: Partial<PlaygroundCopy> | null): PlaygroundCopy {
  return { ...DEFAULT_PLAYGROUND_COPY, ...(messages ?? {}) };
}
