import assert from 'node:assert/strict';
import { handleContent } from '../../src/routes/content.js';
import {
  CONTENT_ORIGIN, env, execCtx, installCache, msmConfig, request, restoreGlobals, stubFetch,
} from '../helpers.js';

let orgSeq = 0;
const nextOrg = () => {
  orgSeq += 1;
  return `org${orgSeq}`;
};

async function run({
  org = nextOrg(), site = 'sat', path = 'page', req, config = [], handler, cached, vars,
}) {
  const stored = installCache({ cached });
  const requests = stubFetch((url, opts) => {
    if (url === `https://admin.da.live/config/${org}/`) return msmConfig(config);
    return handler(url, opts);
  });
  const ctx = execCtx();
  const pathname = `/${org}/${site}/${path}`;
  const incoming = req ?? request(pathname);
  const response = await handleContent({
    request: incoming,
    url: new URL(incoming.url),
    env: env(vars),
    execCtx: ctx,
    params: { org, site, path },
  });
  await Promise.all(ctx.pending);
  return {
    response,
    stored,
    org,
    content: requests.filter((r) => r.url.startsWith(CONTENT_ORIGIN)),
  };
}

describe('handleContent', () => {
  afterEach(restoreGlobals);

  it('serves the satellite page when it exists', async () => {
    const { response, content, org } = await run({ handler: () => new Response('sat') });
    assert.equal(await response.text(), 'sat');
    assert.deepEqual(content.map((r) => r.url), [`${CONTENT_ORIGIN}/${org}/sat/page`]);
  });

  it('forwards method, headers and body to the satellite without following redirects', async () => {
    const org = nextOrg();
    const { content } = await run({
      org,
      req: request(`/${org}/sat/page`, { method: 'PUT', body: 'payload', headers: { Authorization: 'Bearer z' } }),
      handler: () => new Response('ok'),
    });
    const { opts } = content[0];
    assert.equal(opts.method, 'PUT');
    assert.equal(opts.redirect, 'manual');
    assert.equal(opts.headers.get('authorization'), 'Bearer z');
    assert.equal(new TextDecoder().decode(opts.body), 'payload');
  });

  it('preserves the query string and a trailing slash', async () => {
    const org = nextOrg();
    const { content } = await run({
      org,
      req: request(`/${org}/sat/dir/?a=1&b=2`),
      path: 'dir',
      handler: () => new Response('ok'),
    });
    assert.equal(content[0].url, `${CONTENT_ORIGIN}/${org}/sat/dir/?a=1&b=2`);
  });

  it('maps an empty path to the site root', async () => {
    const { content, org } = await run({ path: '', handler: () => new Response('ok') });
    assert.equal(content[0].url, `${CONTENT_ORIGIN}/${org}/sat/`);
  });

  it('returns the satellite 404 when there are no ancestors', async () => {
    const { response, content } = await run({ handler: () => new Response('nope', { status: 404 }) });
    assert.equal(response.status, 404);
    assert.equal(content.length, 1);
  });

  it('inherits from the first ancestor that resolves', async () => {
    const { response, content, org } = await run({
      config: [{ base: 'mid', satellite: 'sat' }, { base: 'top', satellite: 'mid' }],
      handler: (url) => (url.includes('/top/') ? new Response('from top') : new Response('', { status: 404 })),
    });
    assert.equal(await response.text(), 'from top');
    assert.deepEqual(content.map((r) => r.url), [
      `${CONTENT_ORIGIN}/${org}/sat/page`,
      `${CONTENT_ORIGIN}/${org}/mid/page`,
      `${CONTENT_ORIGIN}/${org}/top/page`,
    ]);
    assert.equal(content[1].opts.method, 'GET');
  });

  it('prefers the nearest ancestor when several resolve', async () => {
    const { response } = await run({
      config: [{ base: 'mid', satellite: 'sat' }, { base: 'top', satellite: 'mid' }],
      handler: (url) => (url.includes('/sat/') ? new Response('', { status: 404 }) : new Response(url.split('/')[4])),
    });
    assert.equal(await response.text(), 'mid');
  });

  it('returns the satellite 404 when no ancestor resolves or probes throw', async () => {
    const { response } = await run({
      config: [{ base: 'mid', satellite: 'sat' }, { base: 'top', satellite: 'mid' }],
      handler: (url) => {
        if (url.includes('/mid/')) throw new Error('network');
        return new Response('missing', { status: 404 });
      },
    });
    assert.equal(response.status, 404);
    assert.equal(await response.text(), 'missing');
  });

  it('does not inherit on non-404 errors', async () => {
    const { response, content } = await run({
      config: [{ base: 'base', satellite: 'sat' }],
      handler: () => new Response('denied', { status: 401 }),
    });
    assert.equal(response.status, 401);
    assert.equal(content.length, 1);
  });

  describe('redirects', () => {
    const sheet = (rows) => Response.json({
      total: rows.length, limit: rows.length, offset: 0, data: rows,
    });
    const handler = (url) => {
      if (url.includes('/sat/')) return sheet([{ Source: '/a', Destination: '/sat' }]);
      if (url.includes('/base/')) return sheet([{ Source: '/a', Destination: '/base' }, { Source: '/b', Destination: '/base-b' }]);
      return new Response('', { status: 404 });
    };

    for (const file of ['redirects', 'redirects.json']) {
      it(`merges ${file} across the chain with the satellite winning`, async () => {
        const { response, stored } = await run({
          path: file,
          config: [{ base: 'base', satellite: 'sat' }],
          handler,
        });
        assert.equal(response.headers.get('Content-Type'), 'application/json');
        assert.equal(response.headers.get('Cache-Control'), 'public, max-age=300');
        const json = await response.json();
        assert.deepEqual(json.data, [
          { Source: '/a', Destination: '/sat' },
          { Source: '/b', Destination: '/base-b' },
        ]);
        assert.equal(json.total, 2);
        assert.equal(stored.length, 1);
      });
    }

    it('does not merge when there are no ancestors', async () => {
      const { response, content } = await run({ path: 'redirects', handler });
      assert.equal(content.length, 1);
      assert.equal((await response.json()).data.length, 1);
    });

    it('falls through to the normal flow when nothing in the chain is json', async () => {
      const { response, content } = await run({
        path: 'redirects',
        config: [{ base: 'base', satellite: 'sat' }],
        handler: () => new Response('', { status: 404 }),
      });
      assert.equal(response.status, 404);
      assert.equal(content.length, 4);
    });
  });

  it('honours MAX_INHERITANCE_DEPTH', async () => {
    const { content } = await run({
      vars: { MAX_INHERITANCE_DEPTH: '1' },
      config: [{ base: 'mid', satellite: 'sat' }, { base: 'top', satellite: 'mid' }],
      handler: () => new Response('', { status: 404 }),
    });
    assert.equal(content.length, 2);
  });

  it('honours RESOLVED_CACHE_TTL_SECONDS for merged redirects', async () => {
    const { response } = await run({
      path: 'redirects',
      vars: { RESOLVED_CACHE_TTL_SECONDS: '42' },
      config: [{ base: 'base', satellite: 'sat' }],
      handler: () => Response.json({ data: [{ k: 'a' }] }),
    });
    assert.equal(response.headers.get('Cache-Control'), 'public, max-age=42');
  });

  describe('caching', () => {
    it('returns a cached hit without any fetch', async () => {
      const { response, content } = await run({
        cached: new Response('hit', { headers: { 'Content-Type': 'text/html' } }),
        handler: () => assert.fail('no fetch expected'),
      });
      assert.equal(response.headers.get('x-html2md-img-src'), 'content.da.live');
      assert.equal(await response.text(), 'hit');
      assert.equal(content.length, 0);
    });

    it('stores a successful satellite response', async () => {
      const { stored } = await run({ handler: () => new Response('ok') });
      assert.equal(stored.length, 1);
    });

    it('stores an inherited response', async () => {
      const { stored } = await run({
        config: [{ base: 'base', satellite: 'sat' }],
        handler: (url) => (url.includes('/base/') ? new Response('b') : new Response('', { status: 404 })),
      });
      assert.equal(stored.length, 1);
    });

    it('does not store a 404', async () => {
      const { stored } = await run({ handler: () => new Response('', { status: 404 }) });
      assert.equal(stored.length, 0);
    });
  });
});
