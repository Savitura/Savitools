// Redirect detection in scripts/smoke-web-routes.mjs (Savitura/Savitools#777).
// Run with: npm run test:scripts
//
// A local HTTP fixture stands in for Next.js; nothing is built or started.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { ALLOWED_REDIRECTS, smokeRoute } from './smoke-web-routes.mjs';

const page = (lang) =>
  `<!doctype html><html lang="${lang}"><body>${'<p>tool page</p>'.repeat(20)}</body></html>`;

// Pages and redirects the fixture serves.
const PAGES = {
  '/playground': 'en',
  '/es/docs': 'es',
  '/unrelated': 'en',
  '/es/playground-v2': 'es',
};
const REDIRECTS = {
  '/es/playground': [307, '/playground'], // Spanish route sent to the English page
  '/es/sep10': [302, '/unrelated'], // sent somewhere unrelated
  '/es/old-docs': [308, '/es/docs'], // a canonical redirect within the locale
  '/es/playground-legacy': [301, '/es/playground-v2'],
};

let server;
let baseUrl;

before(async () => {
  server = createServer((req, res) => {
    const redirect = REDIRECTS[req.url];
    if (redirect) {
      res.writeHead(redirect[0], { location: redirect[1] });
      res.end();
      return;
    }
    if (PAGES[req.url]) {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(page(PAGES[req.url]));
      return;
    }
    res.writeHead(404);
    res.end();
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(() => server.close());

describe('smokeRoute redirect checks', () => {
  test('a Spanish route redirected to the English page fails', async () => {
    const result = await smokeRoute(baseUrl, '/es/playground');
    assert.equal(result.passed, false);
    assert.equal(result.status, 200, 'the destination itself answered 200');
    assert.equal(result.error, 'Unexpected redirect from /es/playground to /playground');
  });

  test('a route redirected to an unrelated page fails', async () => {
    const result = await smokeRoute(baseUrl, '/es/sep10');
    assert.equal(result.passed, false);
    assert.equal(result.error, 'Unexpected redirect from /es/sep10 to /unrelated');
  });

  test('an explicitly allowed canonical redirect passes', async () => {
    const allowedRedirects = { '/es/old-docs': '/es/docs' };
    const result = await smokeRoute(baseUrl, '/es/old-docs', { allowedRedirects });
    assert.equal(result.passed, true, result.error);
  });

  test('an allowed redirect only accepts its own destination', async () => {
    const allowedRedirects = { '/es/playground-legacy': '/es/docs' };
    const result = await smokeRoute(baseUrl, '/es/playground-legacy', { allowedRedirects });
    assert.equal(result.passed, false);
    assert.equal(
      result.error,
      'Unexpected redirect from /es/playground-legacy to /es/playground-v2',
    );
  });

  test('a canonical redirect is rejected unless it is listed', async () => {
    assert.deepEqual(ALLOWED_REDIRECTS, {});
    const result = await smokeRoute(baseUrl, '/es/old-docs');
    assert.equal(result.passed, false);
  });

  test('a route served directly still passes', async () => {
    const result = await smokeRoute(baseUrl, '/es/docs');
    assert.equal(result.passed, true, result.error);
    assert.equal(result.status, 200);
  });
});
