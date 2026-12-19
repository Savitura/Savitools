import { render, screen } from '@testing-library/react';
import LocalizedDocsIndexPage from '@/app/[locale]/docs/page';
import RootDocsIndexPage from '@/app/docs/page';
import { API_REFERENCE_URL, normalizeApiDocsUrl, resolveApiDocsUrl } from '@/lib/api-docs';

jest.mock('next/link', () => {
  const MockLink = ({
    children,
    href,
    className,
  }: {
    children: React.ReactNode;
    href: string;
    className?: string;
  }) => (
    <a href={href} className={className}>
      {children}
    </a>
  );
  MockLink.displayName = 'MockLink';
  return MockLink;
});

const originalApiDocsUrl = process.env.NEXT_PUBLIC_API_DOCS_URL;

function restoreEnv() {
  if (originalApiDocsUrl === undefined) {
    delete process.env.NEXT_PUBLIC_API_DOCS_URL;
  } else {
    process.env.NEXT_PUBLIC_API_DOCS_URL = originalApiDocsUrl;
  }
}

describe('api docs URL resolution', () => {
  afterEach(restoreEnv);

  it('normalizes valid http and https Swagger URLs and strips trailing slashes', () => {
    expect(normalizeApiDocsUrl('http://localhost:3001/api/docs')).toBe(
      'http://localhost:3001/api/docs',
    );
    expect(normalizeApiDocsUrl('  https://staging-api.savitura.com/api/docs/  ')).toBe(
      'https://staging-api.savitura.com/api/docs',
    );
  });

  it('strips embedded credentials, query strings, and fragments', () => {
    expect(
      normalizeApiDocsUrl('https://user:secret@staging-api.savitura.com/api/docs?foo=bar#ops'),
    ).toBe('https://staging-api.savitura.com/api/docs');
  });

  it('rejects relative paths, empty values, and non-http(s) schemes', () => {
    expect(normalizeApiDocsUrl('/api/docs')).toBeNull();
    expect(normalizeApiDocsUrl('')).toBeNull();
    expect(normalizeApiDocsUrl('   ')).toBeNull();
    expect(normalizeApiDocsUrl(undefined)).toBeNull();
    expect(normalizeApiDocsUrl(null)).toBeNull();
    expect(normalizeApiDocsUrl('javascript:alert(1)')).toBeNull();
    expect(normalizeApiDocsUrl('ftp://api.savitura.com/api/docs')).toBeNull();
    expect(normalizeApiDocsUrl('api.savitura.com/api/docs')).toBeNull();
  });

  it('reads NEXT_PUBLIC_API_DOCS_URL by default and returns null when unset', () => {
    delete process.env.NEXT_PUBLIC_API_DOCS_URL;
    expect(resolveApiDocsUrl()).toBeNull();

    process.env.NEXT_PUBLIC_API_DOCS_URL = 'https://staging-api.savitura.com/api/docs/';
    expect(resolveApiDocsUrl()).toBe('https://staging-api.savitura.com/api/docs');
  });
});

describe('DocsIndexPage API reference links', () => {
  afterEach(restoreEnv);

  it.each([
    ['localized docs page', LocalizedDocsIndexPage],
    ['root docs page', RootDocsIndexPage],
  ])('%s links to the explicit configured Swagger URL when available', (_label, DocsIndexPage) => {
    process.env.NEXT_PUBLIC_API_DOCS_URL = 'https://staging-api.savitura.com/api/docs/';

    render(<DocsIndexPage />);

    const swaggerLink = screen.getByRole('link', { name: 'Swagger UI' });
    expect(swaggerLink).toHaveAttribute('href', 'https://staging-api.savitura.com/api/docs');
    expect(swaggerLink).toHaveAttribute('target', '_blank');
    expect(swaggerLink).toHaveAttribute('rel', 'noopener noreferrer');

    const referenceLink = screen.getByRole('link', { name: 'API Reference' });
    expect(referenceLink).toHaveAttribute('href', API_REFERENCE_URL);
    expect(referenceLink).toHaveAttribute('target', '_blank');
    expect(referenceLink).toHaveAttribute('rel', 'noopener noreferrer');

    const allHrefs = screen.getAllByRole('link').map((el) => el.getAttribute('href'));
    expect(allHrefs).not.toContain('/api/docs');
  });

  it.each([
    ['localized docs page', LocalizedDocsIndexPage],
    ['root docs page', RootDocsIndexPage],
  ])(
    '%s omits Swagger and retains the working API Reference link when unavailable in production',
    (_label, DocsIndexPage) => {
      delete process.env.NEXT_PUBLIC_API_DOCS_URL;

      render(<DocsIndexPage />);

      expect(screen.queryByRole('link', { name: 'Swagger UI' })).not.toBeInTheDocument();

      const referenceLink = screen.getByRole('link', { name: 'API Reference' });
      expect(referenceLink).toHaveAttribute('href', API_REFERENCE_URL);
      expect(referenceLink).toHaveAttribute('target', '_blank');
      expect(referenceLink).toHaveAttribute('rel', 'noopener noreferrer');

      const allHrefs = screen.getAllByRole('link').map((el) => el.getAttribute('href'));
      expect(allHrefs).not.toContain('/api/docs');
    },
  );

  it('ignores an invalid or web-relative NEXT_PUBLIC_API_DOCS_URL and falls back to API Reference', () => {
    process.env.NEXT_PUBLIC_API_DOCS_URL = '/api/docs';

    render(<LocalizedDocsIndexPage />);

    expect(screen.queryByRole('link', { name: 'Swagger UI' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'API Reference' })).toHaveAttribute(
      'href',
      API_REFERENCE_URL,
    );
  });
});
