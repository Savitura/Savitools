/**
 * Prefix an app-internal path with the active locale. English stays canonical
 * without a prefix, matching the app's default routing.
 */
export function localizeHref(href: string, locale?: string): string {
  if (!href || !locale || locale === 'en') return href;
  if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('#')) return href;
  const prefix = `/${locale}`;
  if (href === prefix || href.startsWith(`${prefix}/`)) return href;
  return `${prefix}${href.startsWith('/') ? '' : '/'}${href}`;
}
