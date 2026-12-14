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

  const load = (org, vars, headers = new Headers()) => {
    const { context } = createTestContext(vars);
    return getLocales(context, org, 'site', headers);
  };

  it('reads the msm-locales rows of the site config and caches them', async () => {
    mockLocales('o1', 'site', [{ locale: '/nl-nl' }]);
    assert.deepEqual(await load('o1'), [{ locale: '/nl-nl' }]);
    assert.deepEqual(await load('o1'), [{ locale: '/nl-nl' }]);
    assert.ok(nock.isDone());
  });

  it('forwards headers without conditional ones', async () => {
    nock(ADMIN_ORIGIN, {
      reqheaders: { authorization: 'Bearer t' },
      badheaders: ['if-none-match', 'if-modified-since'],
    }).get('/config/o2/site/').reply(200, {});
    const headers = new Headers({ authorization: 'Bearer t', 'If-None-Match': '"1"', 'If-Modified-Since': 'x' });
    assert.deepEqual(await load('o2', undefined, headers), []);
    assert.equal(headers.get('If-None-Match'), '"1"');
    assert.ok(nock.isDone());
  });

  it('caches a missing (404) config but not a 401', async () => {
    mockLocales('o3', 'site', [], 404);
    mockLocales('o4', 'site', [], 401);
    mockLocales('o4', 'site', [], 401);
    assert.deepEqual(await load('o3'), []);
    assert.deepEqual(await load('o3'), []);
    assert.deepEqual(await load('o4'), []);
    assert.deepEqual(await load('o4'), []);
    assert.ok(nock.isDone());
  });

  it('tolerates a config without the sheet or that is not JSON', async () => {
    nock(ADMIN_ORIGIN).get('/config/o5/site/').reply(200, 'nope');
    assert.deepEqual(await load('o5'), []);
  });

  it('reads a config saved as a single msm-locales sheet', async () => {
    nock(ADMIN_ORIGIN).get('/config/o8/site/').reply(200, {
      ':sheetname': 'msm-locales', ':type': 'sheet', data: [{ locale: '/nl-nl' }],
    });
    assert.deepEqual(await load('o8'), [{ locale: '/nl-nl' }]);
  });

  it('ignores a single sheet with another name', async () => {
    nock(ADMIN_ORIGIN).get('/config/o9/site/').reply(200, {
      ':sheetname': 'data', ':type': 'sheet', data: [{ locale: '/nl-nl' }],
    });
    assert.deepEqual(await load('o9'), []);
  });

  it('refetches after MSM_CONFIG_TTL_SECONDS', async () => {
    const clock = sinon.useFakeTimers({ now: 1000, toFake: ['Date'] });
    try {
      const vars = { MSM_CONFIG_TTL_SECONDS: '10' };
      mockLocales('o6', 'site', []);
      mockLocales('o6', 'site', [{ locale: '/x' }]);
      await load('o6', vars);
      clock.tick(11000);
      assert.deepEqual(await load('o6', vars), [{ locale: '/x' }]);
    } finally {
      clock.restore();
    }
  });

  it('drops expired entries when it adds one', async () => {
    const clock = sinon.useFakeTimers({ now: 1000, toFake: ['Date'] });
    try {
      const vars = { MSM_CONFIG_TTL_SECONDS: '10' };
      mockLocales('o10', 'site', [{ locale: '/a' }]);
      mockLocales('o11', 'site', []);
      mockLocales('o10', 'site', [{ locale: '/b' }]);
      await load('o10', vars);
      clock.tick(11000);
      await load('o11', vars);
      assert.deepEqual(await load('o10', vars), [{ locale: '/b' }]);
      assert.ok(nock.isDone());
    } finally {
      clock.restore();
    }
  });

  for (const [name, reply] of [
    ['a 500', (scope) => scope.reply(500)],
    ['a 429', (scope) => scope.reply(429)],
    ['a network error', (scope) => scope.replyWithError('down')],
  ]) {
    it(`fails with 502 on ${name}`, async () => {
      reply(nock(ADMIN_ORIGIN).get('/config/o7/site/'));
      await assert.rejects(load('o7'), (e) => e.statusCode === 502);
    });
  }
});
