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
import { findLocale, getLocales } from '../../src/content/locale.js';
import {
  ADMIN_ORIGIN, createTestContext, mockLocales, setup, teardown,
} from '../utils.js';

const rows = [
  { locale: '/eu' },
  { locale: 'eu/nl-nl/', 'links-from': '/global, /eu, , /, eu/nl-nl' },
  { locale: '/en-nl', placeholders: '/shared/nl.json' },
  { locale: ' ' },
  {},
  null,
];

describe('findLocale', () => {
  it('picks the longest whole-folder match', () => {
    const match = findLocale(rows, '/eu/nl-nl/page');
    assert.equal(match.locale, '/eu/nl-nl');
    assert.equal(match.placeholders, '/eu/nl-nl/placeholders.json');
    assert.equal(match.placeholdersRequired, false);
    assert.deepEqual(match.linksFrom, ['/global', '/eu']);
    assert.deepEqual(match.folders, ['/eu', '/eu/nl-nl', '/en-nl']);
  });

  it('matches the folder itself but not a folder with the same prefix', () => {
    assert.equal(findLocale(rows, '/en-nl').locale, '/en-nl');
    assert.equal(findLocale(rows, '/en-nlx/page'), null);
  });

  it('uses and requires a configured placeholders path', () => {
    const match = findLocale(rows, '/en-nl/a');
    assert.equal(match.placeholders, '/shared/nl.json');
    assert.equal(match.placeholdersRequired, true);
    const dotted = [{ locale: '/l', placeholders: '/shared/placeholders.nl-nl.json' }];
    assert.equal(findLocale(dotted, '/l/p').placeholders, '/shared/placeholders.nl-nl.json');
  });

  it('rejects a placeholders path that is not a plain sheet path', () => {
    for (const placeholders of ['https://evil.example/x.json', '/../x.json', '/a/..json', '/.da/x.json', '/a/x', '//x.json', '/x.json?a=1']) {
      const match = findLocale([{ locale: '/l', placeholders }], '/l/p');
      assert.equal(match.placeholders, null, placeholders);
    }
  });

  it('supports a root locale', () => {
    const match = findLocale([{ locale: '/' }], '/page');
    assert.equal(match.locale, '/');
    assert.equal(match.placeholders, '/placeholders.json');
    assert.deepEqual(match.linksFrom, []);
  });

  it('returns null without a matching row', () => {
    assert.equal(findLocale(rows, '/fr/page'), null);
    assert.equal(findLocale([], '/eu'), null);
  });
});

describe('getLocales', () => {
  beforeEach(setup);
  afterEach(teardown);

  const load = (org, headers = new Headers()) => {
    const { context } = createTestContext();
    return getLocales(context, org, 'site', headers);
  };
  const failsWith = (org, statusCode, message) => assert.rejects(
    load(org),
    (e) => e.statusCode === statusCode && e.message.includes(message),
  );

  it('reads the msm-locales rows of the site config on every call', async () => {
    mockLocales('o1', 'site', [{ locale: '/nl-nl' }]);
    mockLocales('o1', 'site', [{ locale: '/fr' }]);
    assert.deepEqual(await load('o1'), [{ locale: '/nl-nl' }]);
    assert.deepEqual(await load('o1'), [{ locale: '/fr' }]);
    assert.ok(nock.isDone());
  });

  it('forwards headers without conditional ones', async () => {
    nock(ADMIN_ORIGIN, {
      reqheaders: { authorization: 'Bearer t' },
      badheaders: ['if-none-match', 'if-modified-since'],
    }).get('/config/o2/site/').reply(200, {});
    const headers = new Headers({ authorization: 'Bearer t', 'If-None-Match': '"1"', 'If-Modified-Since': 'x' });
    assert.deepEqual(await load('o2', headers), []);
    assert.equal(headers.get('If-None-Match'), '"1"');
    assert.ok(nock.isDone());
  });

  it('returns no locales for a site without a config or without the sheet', async () => {
    mockLocales('o3', 'site', [], 404);
    nock(ADMIN_ORIGIN).get('/config/o4/site/').reply(200, { data: { data: [] } });
    nock(ADMIN_ORIGIN).get('/config/o5/site/').reply(200, 'null');
    assert.deepEqual(await load('o3'), []);
    assert.deepEqual(await load('o4'), []);
    assert.deepEqual(await load('o5'), []);
  });

  it('reads a config saved as a single msm-locales sheet', async () => {
    nock(ADMIN_ORIGIN).get('/config/o6/site/').reply(200, {
      ':sheetname': 'msm-locales', ':type': 'sheet', data: [{ locale: '/nl-nl' }],
    });
    assert.deepEqual(await load('o6'), [{ locale: '/nl-nl' }]);
  });

  it('ignores a single sheet with another name', async () => {
    nock(ADMIN_ORIGIN).get('/config/o7/site/').reply(200, {
      ':sheetname': 'data', ':type': 'sheet', data: [{ locale: '/nl-nl' }],
    });
    assert.deepEqual(await load('o7'), []);
  });

  it('keeps a 401, so a missing authorization shows as such', async () => {
    mockLocales('o8', 'site', [], 401);
    await failsWith('o8', 401, '(401)');
  });

  for (const [name, reply, message] of [
    ['a 403', (scope) => scope.reply(403), '(403)'],
    ['a 500', (scope) => scope.reply(500), '(500)'],
    ['a 429', (scope) => scope.reply(429), '(429)'],
    ['a network error', (scope) => scope.replyWithError('down'), '(network error)'],
  ]) {
    it(`fails with 424 on ${name}`, async () => {
      reply(nock(ADMIN_ORIGIN).get('/config/o9/site/'));
      await failsWith('o9', 424, message);
    });
  }

  it('fails with 424 when the body cannot be read', async () => {
    const { context } = createTestContext();
    const body = new ReadableStream({
      start(controller) {
        controller.error(new Error('reset'));
      },
    });
    const stub = sinon.stub(globalThis, 'fetch').resolves(new Response(body));
    try {
      await assert.rejects(
        getLocales(context, 'o10', 'site', new Headers()),
        (e) => e.statusCode === 424 && e.message.includes('(body)'),
      );
    } finally {
      stub.restore();
    }
  });

  it('fails with 422 on a config that is not JSON', async () => {
    nock(ADMIN_ORIGIN).get('/config/o11/site/').reply(200, 'nope');
    await failsWith('o11', 422, 'not valid JSON');
  });

  for (const [name, body] of [
    ['a multi-sheet', { 'msm-locales': { rows: [] } }],
    ['a single sheet', { ':sheetname': 'msm-locales', data: {} }],
    ['a null sheet', { 'msm-locales': null }],
  ]) {
    it(`fails with 422 on an msm-locales ${name} without rows`, async () => {
      nock(ADMIN_ORIGIN).get('/config/o12/site/').reply(200, body);
      await failsWith('o12', 422, 'msm-locales is not a valid sheet');
    });
  }
});
