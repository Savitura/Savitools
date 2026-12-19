export const API_REFERENCE_URL =
  'https://github.com/Savitura/Savitools/blob/main/docs/api-reference.md';

/**
 * Validate and normalise an explicit Swagger / API docs URL.
 *
 * Requires an absolute `http:` or `https:` URL so a web-relative path such as
 * `/api/docs` cannot sneak back in. Credentials, query strings, fragments and
 * trailing slashes are stripped.
 */
export function normalizeApiDocsUrl(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;

  url.username = '';
  url.password = '';
  url.search = '';
  url.hash = '';

  const path = url.pathname.replace(/\/+$/, '');
  return `${url.origin}${path}`;
}

/**
 * Resolve the configured Swagger UI address, or `null` when Swagger is
 * unavailable (e.g. production deployments where the Nest API does not mount
 * Swagger).
 *
 * Keep `process.env.NEXT_PUBLIC_API_DOCS_URL` as a literal member expression
 * so Next.js can inline it when building the web bundle.
 */
export function resolveApiDocsUrl(configuredUrl?: string | null): string | null {
  return normalizeApiDocsUrl(
    configuredUrl === undefined ? process.env.NEXT_PUBLIC_API_DOCS_URL : configuredUrl,
  );
}
