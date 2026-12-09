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
  content, createTestContext, installCache, mockMsmConfig, request, setup, teardown,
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
  org = nextOrg(), site = 'sat', path = '/page', req, config = [], vars, cached,
}) {
  const stored = installCache({ cached });
  mockMsmConfig(org, config);
  const incoming = req ?? request(`/${org}/${site}${path}`);
  const { context, pending } = createTestContext(vars);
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
    it('returns a cached hit without any fetch', async () => {
      const { response } = await run({
        cached: new Response('hit', { headers: { 'Content-Type': 'text/html' } }),
      });
      assert.equal(response.headers.get('x-html2md-img-src'), 'content.da.live');
      assert.equal(await response.text(), 'hit');
      assert.equal(nock.pendingMocks().length, 1);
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
});
