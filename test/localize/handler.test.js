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
import sinon from 'sinon';
import handler from '../../src/localize/handler.js';
import {
  ADMIN_ORIGIN, content, createTestContext, mockLocales, request, setup, teardown,
} from '../utils.js';

const html = { 'Content-Type': 'text/html' };
const nlNl = [{ locale: '/nl-nl', 'links-from': '/en-nl' }];
const sheet = (value) => ({ data: [{ key: 'country', value }] });

let orgSeq = 0;
const nextOrg = () => {
  orgSeq += 1;
  return `lo${orgSeq}`;
};

async function run({
  org, path = '/nl-nl/page', locales = nlNl, req, log,
}) {
  if (locales) {
    mockLocales(org, 'sat', locales);
  }
  const { context } = createTestContext();
  if (log) {
    context.log = log;
  }
  return handler(context, {
    request: req ?? request(`/localize/${org}/sat${path}`), org, site: 'sat', path, queryString: '',
  });
}

describe('localize overlay route', () => {
  beforeEach(setup);
  afterEach(teardown);

  it('returns the localized page with image auth', async () => {
    const org = nextOrg();
    content({ badheaders: ['if-none-match'] })
      .get(`/${org}/sat/nl-nl/page`).reply(200, '<h1>Ship to {{country}}</h1><a href="/en-nl/x">x</a>', { ...html, ETag: '"1"' })
      .get(`/${org}/sat/nl-nl/placeholders.json`)
      .reply(200, sheet('Nederland'));
    const res = await run({
      org, req: request(`/localize/${org}/sat/nl-nl/page`, { headers: { 'If-None-Match': '"1"' } }),
    });
    assert.equal(res.status, 200);
    assert.equal(await res.text(), '<h1>Ship to Nederland</h1><a href="/nl-nl/x">x</a>');
    assert.equal(res.headers.get('x-html2md-img-src'), 'content.da.live');
    assert.equal(res.headers.get('ETag'), null);
  });

  it('returns 404 for a path outside any locale, without reading the page', async () => {
    const res = await run({ org: nextOrg(), path: '/fr/page' });
    assert.equal(res.status, 404);
  });

  it('serves an unchanged page as DA has it', async () => {
    const org = nextOrg();
    content().get(`/${org}/sat/nl-nl/page`).reply(200, '<p  class="a">plain</p>', { ...html, ETag: '"1"' });
    const res = await run({ org });
    assert.equal(res.status, 200);
    assert.equal(await res.text(), '<p  class="a">plain</p>');
    assert.equal(res.headers.get('ETag'), '"1"');
    assert.equal(res.headers.get('x-html2md-img-src'), 'content.da.live');
  });

  it('serves an unchanged JSON sheet as DA has it', async () => {
    const org = nextOrg();
    content().get(`/${org}/sat/nl-nl/data.json`).reply(200, { data: [{ a: 'b' }] });
    const res = await run({ org, path: '/nl-nl/data.json' });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { data: [{ a: 'b' }] });
  });

  it('returns 404 for other files, so they come from the content source', async () => {
    const org = nextOrg();
    content().get(`/${org}/sat/nl-nl/image.png`).reply(200, 'png', { 'Content-Type': 'image/png' });
    assert.equal((await run({ org, path: '/nl-nl/image.png' })).status, 404);
  });

  for (const status of [401, 403, 404]) {
    it(`returns 404 when DA returns ${status}`, async () => {
      const org = nextOrg();
      content().get(`/${org}/sat/nl-nl/page`).reply(status);
      assert.equal((await run({ org })).status, 404);
    });
  }

  for (const status of [429, 503]) {
    it(`fails with 424 when DA returns ${status}, so admin does not fall back`, async () => {
      const org = nextOrg();
      content().get(`/${org}/sat/nl-nl/page`).reply(status);
      await assert.rejects(
        run({ org }),
        (e) => e.statusCode === 424 && e.message.includes(String(status)),
      );
    });
  }

  it('returns 405 for other methods', async () => {
    const org = nextOrg();
    const res = await run({ org, locales: null, req: request(`/localize/${org}/sat/nl-nl/page`, { method: 'HEAD' }) });
    assert.equal(res.status, 405);
    assert.equal(res.headers.get('Allow'), 'GET');
  });

  it('passes author errors through as 422', async () => {
    const org = nextOrg();
    content()
      .get(`/${org}/sat/nl-nl/page`).reply(200, '<p>{{nope}}</p>', html)
      .get(`/${org}/sat/nl-nl/placeholders.json`)
      .reply(200, sheet('Nederland'));
    await assert.rejects(run({ org }), (e) => e.statusCode === 422);
  });

  it('fails with 424 when the placeholders cannot be read', async () => {
    const org = nextOrg();
    content()
      .get(`/${org}/sat/nl-nl/page`).reply(200, '<p>{{country}}</p>', html)
      .get(`/${org}/sat/nl-nl/placeholders.json`)
      .reply(503);
    await assert.rejects(run({ org }), (e) => e.statusCode === 424 && e.message.includes('(503)'));
  });

  for (const status of [401, 403]) {
    it(`fails with 424 when the site config returns ${status}, so admin does not fall back`, async () => {
      const org = nextOrg();
      mockLocales(org, 'sat', [], status);
      const log = { error: sinon.spy() };
      await assert.rejects(
        run({ org, locales: null, log }),
        (e) => e.statusCode === 424 && e.message.includes(`(${status})`),
      );
      // A 401 is mapped here and logged; a 403 is already a 424 and is left to the catch-all.
      assert.equal(log.error.callCount, status === 401 ? 1 : 0);
    });
  }

  it('turns a failure to read the site config into 424', async () => {
    const org = nextOrg();
    nock(ADMIN_ORIGIN).get(`/config/${org}/sat/`).reply(500);
    const log = { error: sinon.spy() };
    await assert.rejects(run({ org, locales: null, log }), (e) => e.statusCode === 424);
    assert.equal(log.error.callCount, 0);
  });

  it('turns an unexpected error into 424 without its message', async () => {
    const org = nextOrg();
    content().get(`/${org}/sat/nl-nl/page`).replyWithError('secret detail');
    const log = { error: sinon.spy() };
    await assert.rejects(run({ org, log }), (e) => e.statusCode === 424 && e.message === 'localization failed');
    assert.equal(log.error.callCount, 1);
  });
});
