/*
 * Copyright 2026 Adobe. All rights reserved.
 * This file is licensed to you under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License. You may obtain a copy
 * of the License at http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software distributed under
 * the License is distributed on an "AS IS" BASIS, WITHOUT WARRANTIES OR REPRESENTATIONS
 * OF ANY KIND, either express or implied. See the License for the specific language
 * governing permissions and limitations under the License.
 */
import assert from 'node:assert/strict';
import nock from 'nock';
import handler from '../../src/content/handler.js';
import {
  ADMIN_ORIGIN, content, createTestContext, installCache, request, setup, teardown,
} from '../utils.js';

let orgSeq = 0;
const nextOrg = () => {
  orgSeq += 1;
  return `org${orgSeq}`;
};

/**
 * Runs the handler for `/{org}/{site}{path}` with the MSM config mocked.
 */
async function run({
  org = nextOrg(), site = 'sat', path = '/page', req, config = [], locales = [], vars, cached, log,
}) {
  const stored = installCache({ cached });
  nock(ADMIN_ORIGIN).get(`/config/${org}/`).optionally().reply(200, { msm: { data: config } });
  nock(ADMIN_ORIGIN).get(`/config/${org}/${site}/`).optionally()
    .reply(200, { 'msm-locales': { data: locales } });
  const incoming = req ?? request(`/${org}/${site}${path}`);
  const { context, pending } = createTestContext(vars);
  if (log) {
    context.log = log;
  }
  const search = new URL(incoming.url).searchParams.toString();
  const info = {
    request: incoming, org, site, path, queryString: search ? `?${search}` : '',
  };
  const response = await handler(context, info);
  await Promise.all(pending);
  return { response, stored, org };
}

const notFound = { status: 404 };

describe('content handler', () => {
  beforeEach(setup);
  afterEach(teardown);

  it('serves the satellite page when it exists', async () => {
    const org = nextOrg();
    content().get(`/${org}/sat/page`).reply(200, 'sat');
    const { response } = await run({ org });
    assert.equal(await response.text(), 'sat');
    assert.ok(nock.isDone());
  });

  it('forwards method, headers and body to the satellite', async () => {
    const org = nextOrg();
    content({ reqheaders: { authorization: 'Bearer z' } })
      .put(`/${org}/sat/page`, 'payload').reply(201, 'created');
    const { response } = await run({
      org,
      req: request(`/${org}/sat/page`, { method: 'PUT', body: 'payload', headers: { Authorization: 'Bearer z' } }),
    });
    assert.equal(response.status, 201);
    assert.ok(nock.isDone());
  });

  it('does not follow redirects from the satellite', async () => {
    const org = nextOrg();
    content().get(`/${org}/sat/page`).reply(302, '', { Location: 'https://elsewhere.example/' });
    const { response } = await run({ org });
    assert.equal(response.status, 302);
    assert.equal(response.headers.get('location'), 'https://elsewhere.example/');
  });

  it('preserves the query string and a trailing slash', async () => {
    const org = nextOrg();
    content().get(`/${org}/sat/dir/?a=1&b=2`).reply(200, 'ok');
    const { response } = await run({ org, path: '/dir/', req: request(`/${org}/sat/dir/?a=1&b=2`) });
    assert.equal(response.status, 200);
    assert.ok(nock.isDone());
  });

  it('returns the satellite 404 when there are no ancestors', async () => {
    const org = nextOrg();
    content().get(`/${org}/sat/page`).reply(404, 'nope');
    const { response } = await run({ org });
    assert.equal(response.status, 404);
    assert.equal(await response.text(), 'nope');
  });

  it('inherits from the first ancestor that resolves', async () => {
    const org = nextOrg();
    content()
      .get(`/${org}/sat/page`).reply(404)
      .get(`/${org}/mid/page`)
      .reply(404)
      .get(`/${org}/top/page`)
      .reply(200, 'from top');
    const { response } = await run({
      org,
      config: [{ base: 'mid', satellite: 'sat' }, { base: 'top', satellite: 'mid' }],
    });
    assert.equal(await response.text(), 'from top');
    assert.ok(nock.isDone());
  });

  it('prefers the nearest ancestor when several resolve', async () => {
    const org = nextOrg();
    content()
      .get(`/${org}/sat/page`).reply(404)
      .get(`/${org}/mid/page`)
      .reply(200, 'mid')
      .get(`/${org}/top/page`)
      .reply(200, 'top');
    const { response } = await run({
      org,
      config: [{ base: 'mid', satellite: 'sat' }, { base: 'top', satellite: 'mid' }],
    });
    assert.equal(await response.text(), 'mid');
  });

  it('returns the satellite 404 when no ancestor resolves or probes fail', async () => {
    const org = nextOrg();
    content()
      .get(`/${org}/sat/page`).reply(404, 'missing')
      .get(`/${org}/mid/page`)
      .replyWithError('network')
      .get(`/${org}/top/page`)
      .reply(404);
    const { response } = await run({
      org,
      config: [{ base: 'mid', satellite: 'sat' }, { base: 'top', satellite: 'mid' }],
    });
    assert.equal(response.status, 404);
    assert.equal(await response.text(), 'missing');
  });

  it('does not inherit on non-404 errors', async () => {
    const org = nextOrg();
    content().get(`/${org}/sat/page`).reply(401, 'denied');
    const { response } = await run({ org, config: [{ base: 'base', satellite: 'sat' }] });
    assert.equal(response.status, 401);
    assert.ok(nock.isDone());
  });

  it('honours MAX_INHERITANCE_DEPTH', async () => {
    const org = nextOrg();
    content()
      .get(`/${org}/sat/page`).reply(404)
      .get(`/${org}/mid/page`)
      .reply(404);
    const { response } = await run({
      org,
      vars: { MAX_INHERITANCE_DEPTH: '1' },
      config: [{ base: 'mid', satellite: 'sat' }, { base: 'top', satellite: 'mid' }],
    });
    assert.equal(response.status, 404);
    assert.ok(nock.isDone());
  });

  describe('redirects', () => {
    const sheet = (rows) => ({
      total: rows.length, limit: rows.length, offset: 0, data: rows,
    });
    const mockSheets = (org, file) => content()
      .get(`/${org}/sat/${file}`).reply(200, sheet([{ Source: '/a', Destination: '/sat' }]))
      .get(`/${org}/base/${file}`)
      .reply(200, sheet([
        { Source: '/a', Destination: '/base' },
        { Source: '/b', Destination: '/base-b' },
      ]));

    for (const file of ['redirects', 'redirects.json']) {
      it(`merges ${file} across the chain with the satellite winning`, async () => {
        const org = nextOrg();
        mockSheets(org, file);
        const { response, stored } = await run({
          org, path: `/${file}`, config: [{ base: 'base', satellite: 'sat' }],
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

    it('honours RESOLVED_CACHE_TTL_SECONDS', async () => {
      const org = nextOrg();
      mockSheets(org, 'redirects');
      const { response } = await run({
        org,
        path: '/redirects',
        vars: { RESOLVED_CACHE_TTL_SECONDS: '42' },
        config: [{ base: 'base', satellite: 'sat' }],
      });
      assert.equal(response.headers.get('Cache-Control'), 'public, max-age=42');
    });

    it('does not merge when there are no ancestors', async () => {
      const org = nextOrg();
      content().get(`/${org}/sat/redirects`).reply(200, sheet([{ Source: '/a', Destination: '/sat' }]));
      const { response } = await run({ org, path: '/redirects' });
      assert.equal((await response.json()).data.length, 1);
    });

    it('falls through to the normal flow when nothing in the chain is json', async () => {
      const org = nextOrg();
      content()
        .get(`/${org}/sat/redirects`).times(2).reply(404)
        .get(`/${org}/base/redirects`)
        .times(2)
        .reply(404);
      const { response } = await run({
        org, path: '/redirects', config: [{ base: 'base', satellite: 'sat' }],
      });
      assert.equal(response.status, 404);
      assert.ok(nock.isDone());
    });
  });

  describe('caching', () => {
    it('returns a cached hit without fetching the org config or content', async () => {
      const org = nextOrg();
      nock(ADMIN_ORIGIN).get(`/config/${org}/`).reply(200, {});
      const { response } = await run({
        org, cached: new Response('hit', { headers: { 'Content-Type': 'text/html' } }),
      });
      assert.equal(response.headers.get('x-html2md-img-src'), 'content.da.live');
      assert.equal(await response.text(), 'hit');
      assert.deepEqual(nock.pendingMocks(), [`GET ${ADMIN_ORIGIN}:443/config/${org}/`]);
    });

    it('stores a successful satellite response', async () => {
      const org = nextOrg();
      content().get(`/${org}/sat/page`).reply(200, 'ok');
      assert.equal((await run({ org })).stored.length, 1);
    });

    it('stores an inherited response', async () => {
      const org = nextOrg();
      content().get(`/${org}/sat/page`).reply(404).get(`/${org}/base/page`)
        .reply(200, 'b');
      const { stored } = await run({ org, config: [{ base: 'base', satellite: 'sat' }] });
      assert.equal(stored.length, 1);
    });

    it('does not store a 404', async () => {
      const org = nextOrg();
      content().get(`/${org}/sat/page`).reply(404);
      assert.equal((await run({ org })).stored.length, 0);
    });
  });

  describe('image auth', () => {
    for (const host of ['content.da.live', 'stage-content.da.live']) {
      it(`allows ${host} images on HTML`, async () => {
        const org = nextOrg();
        nock(`https://${host}`).get(`/${org}/sat/page`).reply(200, '<h1>x</h1>', {
          'Content-Type': 'text/html; charset=utf-8',
          'X-Upstream': 'preserved',
        });
        const { response, stored } = await run({
          org, vars: { CONTENT_ORIGIN: `https://${host}` },
        });
        assert.equal(response.headers.get('x-html2md-img-src'), host);
        assert.equal(response.headers.get('X-Upstream'), 'preserved');
        assert.equal(stored[0].headers.get('x-html2md-img-src'), host);
      });
    }

    it('applies to inherited HTML', async () => {
      const org = nextOrg();
      content().get(`/${org}/sat/page`).reply(notFound.status)
        .get(`/${org}/base/page`)
        .reply(200, '<h1>b</h1>', { 'Content-Type': 'text/html' });
      const { response } = await run({ org, config: [{ base: 'base', satellite: 'sat' }] });
      assert.equal(response.headers.get('x-html2md-img-src'), 'content.da.live');
    });

    it('is not added to non-HTML responses', async () => {
      const org = nextOrg();
      content().get(`/${org}/sat/page`).reply(200, '{}', { 'Content-Type': 'application/json' });
      const { response } = await run({ org });
      assert.equal(response.headers.get('x-html2md-img-src'), null);
    });
  });

  describe('locales', () => {
    const html = { 'Content-Type': 'text/html; charset=utf-8' };
    const nlNl = [{ locale: '/nl-nl', 'links-from': '/en-nl' }];
    const page = '<h1>Brand {{country}}</h1><a href="/en-nl/ship">/en-nl/ship</a>';
    const localized = '<h1>Brand Nederland</h1><a href="/nl-nl/ship">/nl-nl/ship</a>';
    const sheet = (value) => ({ data: [{ Key: 'country', Text: value }] });

    it('localizes a satellite page without caching it', async () => {
      const org = nextOrg();
      content()
        .get(`/${org}/sat/nl-nl/page`)
        .reply(200, page, {
          ...html, 'Content-Length': String(page.length), ETag: '"1"', 'Last-Modified': 'x', 'X-Upstream': 'kept',
        })
        .get(`/${org}/sat/nl-nl/placeholders.json`)
        .reply(200, sheet('Nederland'));
      const { response, stored } = await run({
        org,
        path: '/nl-nl/page',
        locales: nlNl,
        cached: new Response('stale', { headers: html }),
      });
      assert.equal(await response.text(), localized);
      assert.equal(response.headers.get('x-html2md-img-src'), 'content.da.live');
      assert.equal(response.headers.get('X-Upstream'), 'kept');
      for (const name of ['Content-Length', 'ETag', 'Last-Modified']) {
        assert.equal(response.headers.get(name), null, name);
      }
      assert.equal(stored.length, 0);
      assert.ok(nock.isDone());
    });

    it('localizes an inherited page with values from the requested site only', async () => {
      const org = nextOrg();
      content()
        .get(`/${org}/sat/nl-nl/page`).reply(404)
        .get(`/${org}/base/nl-nl/page`)
        .reply(200, page, html)
        .get(`/${org}/sat/nl-nl/placeholders.json`)
        .reply(200, sheet('Nederland'));
      const { response } = await run({
        org, path: '/nl-nl/page', config: [{ base: 'base', satellite: 'sat' }], locales: nlNl,
      });
      assert.equal(await response.text(), localized);
      assert.ok(nock.isDone());
    });

    it('keeps placeholders when the site has no sheet, and still moves links', async () => {
      const org = nextOrg();
      content()
        .get(`/${org}/sat/nl-nl/page`).reply(200, page, { ...html, ETag: '"1"' })
        .get(`/${org}/sat/nl-nl/placeholders.json`)
        .reply(404);
      const { response } = await run({ org, path: '/nl-nl/page', locales: nlNl });
      assert.equal(await response.text(), '<h1>Brand {{country}}</h1><a href="/nl-nl/ship">/nl-nl/ship</a>');
    });

    it('returns an unchanged page as it came', async () => {
      const org = nextOrg();
      const body = '<p  class="a"   id="b">x &amp; y</p>';
      content().get(`/${org}/sat/nl-nl/page`).reply(200, body, { ...html, ETag: '"1"' });
      const { response } = await run({ org, path: '/nl-nl/page', locales: [{ locale: '/nl-nl' }] });
      assert.equal(await response.text(), body);
      assert.equal(response.headers.get('ETag'), '"1"');
    });

    it('does not forward conditional request headers', async () => {
      const org = nextOrg();
      content({ badheaders: ['if-none-match', 'if-modified-since'] })
        .get(`/${org}/sat/nl-nl/page`).reply(200, '<p>x</p>', html);
      const { response } = await run({
        org,
        path: '/nl-nl/page',
        locales: nlNl,
        req: request(`/${org}/sat/nl-nl/page`, {
          headers: { 'If-None-Match': '"1"', 'If-Modified-Since': 'x' },
        }),
      });
      assert.equal(await response.text(), '<p>x</p>');
    });

    it('replaces placeholders in JSON sheets', async () => {
      const org = nextOrg();
      content()
        .get(`/${org}/sat/nl-nl/data.json`).reply(200, { data: [{ t: '{{country}}' }] })
        .get(`/${org}/sat/nl-nl/placeholders.json`)
        .reply(200, sheet('Nederland'));
      const { response } = await run({ org, path: '/nl-nl/data.json', locales: nlNl });
      assert.deepEqual(await response.json(), { data: [{ t: 'Nederland' }] });
    });

    it('keeps JSON placeholders when the site has no sheet', async () => {
      const org = nextOrg();
      content()
        .get(`/${org}/sat/nl-nl/data.json`).reply(200, { data: [{ t: '{{country}}' }] })
        .get(`/${org}/sat/nl-nl/placeholders.json`)
        .reply(404);
      const { response } = await run({ org, path: '/nl-nl/data.json', locales: nlNl });
      assert.deepEqual(await response.json(), { data: [{ t: '{{country}}' }] });
    });

    it('keeps JSON that does not parse', async () => {
      const org = nextOrg();
      content()
        .get(`/${org}/sat/nl-nl/data.json`).reply(200, '{"t":"{{country}}"', { 'Content-Type': 'application/json' })
        .get(`/${org}/sat/nl-nl/placeholders.json`)
        .reply(200, sheet('Nederland'));
      const { response } = await run({ org, path: '/nl-nl/data.json', locales: nlNl });
      assert.equal(await response.text(), '{"t":"{{country}}"');
    });

    it('serves the placeholders sheet itself unchanged', async () => {
      const org = nextOrg();
      content().get(`/${org}/sat/nl-nl/placeholders.json`).reply(200, sheet('{{country}}'));
      const { response } = await run({ org, path: '/nl-nl/placeholders.json', locales: nlNl });
      assert.deepEqual(await response.json(), sheet('{{country}}'));
    });

    for (const [name, reply] of [
      ['errors', (scope) => scope.reply(401, '{{x}}', html)],
      ['non-text content', (scope) => scope.reply(200, '{{x}}', { 'Content-Type': 'image/png' })],
      ['content without a type', (scope) => scope.reply(200, '{{x}}')],
    ]) {
      it(`passes through ${name}`, async () => {
        const org = nextOrg();
        reply(content().get(`/${org}/sat/nl-nl/page`));
        const { response } = await run({ org, path: '/nl-nl/page', locales: nlNl });
        assert.equal(await response.text(), '{{x}}');
      });
    }

    it('does not read the site config for other methods', async () => {
      const org = nextOrg();
      content().put(`/${org}/sat/nl-nl/page`).reply(201, '{{x}}', html);
      const { response } = await run({
        org, path: '/nl-nl/page', locales: nlNl, req: request(`/${org}/sat/nl-nl/page`, { method: 'PUT', body: 'b' }),
      });
      assert.equal(await response.text(), '{{x}}');
    });

    it('keeps caching paths outside a configured locale', async () => {
      const { response, stored } = await run({
        path: '/other/page', locales: nlNl, cached: new Response('hit', { headers: html }),
      });
      assert.equal(await response.text(), 'hit');
      assert.equal(stored.length, 0);
    });

    it('merges and caches redirects even under a root locale', async () => {
      const org = nextOrg();
      content()
        .get(`/${org}/sat/redirects.json`).reply(200, { data: [{ Source: '/a', Destination: '/sat-a' }] })
        .get(`/${org}/base/redirects.json`)
        .reply(200, { data: [{ Source: '/b', Destination: '/base-b' }] });
      const { response, stored } = await run({
        org,
        path: '/redirects.json',
        config: [{ base: 'base', satellite: 'sat' }],
        locales: [{ locale: '/', 'links-from': '/en-nl' }],
      });
      assert.equal((await response.json()).data.length, 2);
      assert.equal(stored.length, 1);
    });

    it('fails when a page uses a key without a value', async () => {
      const org = nextOrg();
      content()
        .get(`/${org}/sat/nl-nl/page`).reply(200, '<p>{{country}} {{nope}}</p>', html)
        .get(`/${org}/sat/nl-nl/placeholders.json`)
        .reply(200, sheet('Nederland'));
      await assert.rejects(
        run({ org, path: '/nl-nl/page', locales: nlNl }),
        (e) => e.statusCode === 422 && e.message.includes('missing value for {{nope}}'),
      );
    });

    it('fails when a configured placeholders sheet is missing', async () => {
      const org = nextOrg();
      content()
        .get(`/${org}/sat/nl-nl/page`).reply(200, '<p>{{country}}</p>', html)
        .get(`/${org}/sat/shared/nl.json`)
        .reply(404);
      await assert.rejects(
        run({
          org, path: '/nl-nl/page', locales: [{ locale: '/nl-nl', placeholders: '/shared/nl.json' }],
        }),
        (e) => e.statusCode === 422 && e.message.includes('/shared/nl.json not found'),
      );
    });

    it('fails when the placeholders path is invalid and the page has placeholders', async () => {
      const org = nextOrg();
      content().get(`/${org}/sat/nl-nl/page`).reply(200, '<p>{{country}}</p>', html);
      await assert.rejects(
        run({
          org, path: '/nl-nl/page', locales: [{ locale: '/nl-nl', placeholders: 'https://x/p.json' }],
        }),
        (e) => e.statusCode === 422 && e.message.includes('/nl-nl'),
      );
    });

    for (const [name, reply, statusCode] of [
      ['a 503', (scope) => scope.reply(503), 424],
      ['a 403', (scope) => scope.reply(403), 424],
      ['a 401, which stays 401', (scope) => scope.reply(401), 401],
      ['a malformed config', (scope) => scope.reply(200, 'nope'), 422],
    ]) {
      it(`fails every path when the site config returns ${name}`, async () => {
        const org = nextOrg();
        installCache();
        reply(nock(ADMIN_ORIGIN).get(`/config/${org}/sat/`));
        const { context } = createTestContext();
        await assert.rejects(
          handler(context, {
            request: request(`/${org}/sat/page`), org, site: 'sat', path: '/page', queryString: '',
          }),
          (e) => e.statusCode === statusCode,
        );
      });
    }
  });
});
