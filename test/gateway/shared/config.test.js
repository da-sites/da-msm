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
import { readSource } from '../../../src/gateway/shared/backend.js';
import {
  isName, readEffectiveConfig, readTranslationConfig, rows, TRANSLATION_CONFIG,
} from '../../../src/gateway/shared/config.js';
import {
  ADMIN_ORIGIN, AEM_ADMIN_ORIGIN, AEM_API_ORIGIN, env, setup, teardown,
} from '../../utils.js';

function helix5(...sites) {
  sites.forEach((site) => nock(AEM_ADMIN_ORIGIN).get(`/ping/o/${site}`).reply(200));
}

function daSource(site, path = TRANSLATION_CONFIG) {
  return nock(ADMIN_ORIGIN).get(`/source/o/${site}${path}`);
}

function sheet(tables) {
  return {
    ':type': 'multi-sheet',
    ':names': Object.keys(tables),
    ...Object.fromEntries(Object.entries(tables).map(([k, data]) => [k, { data }])),
  };
}

describe('gateway config', () => {
  beforeEach(setup);
  afterEach(teardown);

  describe('rows', () => {
    it('reads a tab of a multi-sheet', () => {
      assert.deepEqual(rows(sheet({ use: [{ site: 'x' }] }), 'use'), [{ site: 'x' }]);
      assert.deepEqual(rows(sheet({ use: [] }), 'connectors'), []);
      assert.deepEqual(rows({ use: { data: 'nope' } }, 'use'), []);
      assert.deepEqual(rows(null, 'use'), []);
    });

    it('reads a single sheet by its name', () => {
      assert.deepEqual(rows({ ':type': 'sheet', ':sheetname': 'use', data: [{ site: 'x' }] }, 'use'), [{ site: 'x' }]);
      assert.deepEqual(rows({ ':type': 'sheet', data: [{ id: 'a' }] }, 'data'), [{ id: 'a' }]);
      assert.deepEqual(rows({ ':type': 'sheet', data: [{ id: 'a' }] }, 'connectors'), []);
      assert.deepEqual(rows({ ':type': 'sheet', ':sheetname': 'use' }, 'use'), []);
    });
  });

  it('validates names', () => {
    assert.equal(isName('my-site'), true);
    assert.equal(isName('a/b'), false);
    assert.equal(isName(''), false);
    assert.equal(isName(undefined), false);
  });

  describe('readSource', () => {
    it('reads from DA admin on Helix 5 and revalidates with the ETag', async () => {
      helix5('s');
      daSource('s').reply(200, { a: 1 }, { ETag: '"e1"' });
      daSource('s').matchHeader('if-none-match', '"e1"').reply(304);
      assert.deepEqual(await readSource(env(), 'tok', 'o', 's', TRANSLATION_CONFIG), { status: 200, json: { a: 1 } });
      assert.deepEqual(await readSource(env(), 'tok', 'o', 's', TRANSLATION_CONFIG), { status: 200, json: { a: 1 } });
    });

    it('reads from the AEM API on Helix 6', async () => {
      nock(AEM_ADMIN_ORIGIN).get('/ping/o/s').reply(200, '', { 'x-api-upgrade-available': 'true' });
      nock(AEM_API_ORIGIN, { reqheaders: { authorization: 'Bearer tok' } })
        .get(`/o/sites/s/source${TRANSLATION_CONFIG}`).reply(200, { b: 2 });
      assert.deepEqual(await readSource(env(), 'tok', 'o', 's', TRANSLATION_CONFIG), { status: 200, json: { b: 2 } });
    });

    it('does not cache without an ETag and drops a stale entry', async () => {
      helix5('s');
      daSource('s').reply(200, { a: 1 }, { ETag: '"e1"' });
      daSource('s').reply(200, { a: 2 });
      daSource('s').reply(200, { a: 3 });
      await readSource(env(), 'tok', 'o', 's', TRANSLATION_CONFIG);
      await readSource(env(), 'tok', 'o', 's', TRANSLATION_CONFIG);
      const { json } = await readSource(env(), 'tok', 'o', 's', TRANSLATION_CONFIG);
      assert.deepEqual(json, { a: 3 });
    });

    it('returns 403 and 404 to the caller', async () => {
      helix5('s');
      daSource('s').reply(403);
      daSource('s').reply(404);
      assert.deepEqual(await readSource(env(), 'tok', 'o', 's', TRANSLATION_CONFIG), { status: 403 });
      assert.deepEqual(await readSource(env(), 'tok', 'o', 's', TRANSLATION_CONFIG), { status: 404 });
    });

    it('maps 401, unexpected statuses, and invalid JSON', async () => {
      helix5('s');
      daSource('s').reply(401);
      daSource('s').reply(429);
      daSource('s').reply(304);
      daSource('s').reply(200, 'not json');
      const read = () => readSource(env(), 'tok', 'o', 's', TRANSLATION_CONFIG);
      await assert.rejects(read(), { status: 401, code: 'unauthenticated' });
      await assert.rejects(read(), { status: 502, code: 'backend-error' });
      await assert.rejects(read(), { status: 502, code: 'backend-error' });
      await assert.rejects(read(), { status: 502, code: 'backend-error' });
    });
  });

  describe('readTranslationConfig', () => {
    it('returns the own tables, a pointer, or null', async () => {
      helix5('a', 'b', 'c');
      daSource('a').reply(200, sheet({ connectors: [{ id: 'sample' }] }));
      daSource('b').reply(200, sheet({ use: [{ site: ' a ' }] }));
      daSource('c').reply(404);
      assert.deepEqual((await readTranslationConfig(env(), 'tok', 'o', 'a')).use, undefined);
      assert.equal((await readTranslationConfig(env(), 'tok', 'o', 'b')).use, 'a');
      assert.equal(await readTranslationConfig(env(), 'tok', 'o', 'c'), null);
    });

    it('rejects an unreadable config', async () => {
      helix5('a');
      daSource('a').reply(403);
      await assert.rejects(readTranslationConfig(env(), 'tok', 'o', 'a'), { status: 403, code: 'translation-config-unreadable' });
    });
  });

  describe('readEffectiveConfig', () => {
    it('returns the own config', async () => {
      helix5('a');
      const own = sheet({ connectors: [{ id: 'sample' }] });
      daSource('a').reply(200, own);
      assert.deepEqual(await readEffectiveConfig(env(), 'tok', 'o', 'a'), { site: 'a', sheet: own });
    });

    it('returns null without a config', async () => {
      helix5('a');
      daSource('a').reply(404);
      assert.equal(await readEffectiveConfig(env(), 'tok', 'o', 'a'), null);
    });

    it('follows one pointer', async () => {
      helix5('a', 'b');
      const target = sheet({ connectors: [{ id: 'sample' }] });
      daSource('a').reply(200, sheet({ use: [{ site: 'b' }] }));
      daSource('b').reply(200, target);
      assert.deepEqual(await readEffectiveConfig(env(), 'tok', 'o', 'a'), { site: 'b', sheet: target });
    });

    [
      ['itself', sheet({ use: [{ site: 'a' }] })],
      ['another org', sheet({ use: [{ site: 'other/b' }] })],
      ['an unknown site', sheet({ use: [{ site: 'b' }] }), 404],
      ['a chain', sheet({ use: [{ site: 'b' }] }), sheet({ use: [{ site: 'c' }] })],
    ].forEach(([name, own, target]) => {
      it(`rejects a pointer to ${name}`, async () => {
        helix5('a', 'b');
        daSource('a').reply(200, own);
        if (target === 404) {
          daSource('b').reply(404);
        } else if (target) {
          daSource('b').reply(200, target);
        }
        await assert.rejects(readEffectiveConfig(env(), 'tok', 'o', 'a'), { status: 403, code: 'translation-config-invalid' });
      });
    });

    it('rejects an unreadable target', async () => {
      helix5('a', 'b');
      daSource('a').reply(200, sheet({ use: [{ site: 'b' }] }));
      daSource('b').reply(403);
      await assert.rejects(readEffectiveConfig(env(), 'tok', 'o', 'a'), { status: 403, code: 'translation-config-unreadable' });
    });
  });
});
