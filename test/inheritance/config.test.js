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
import { getMsmConfig } from '../../src/inheritance/config.js';
import {
  ADMIN_ORIGIN, createTestContext, mockMsmConfig, setup, teardown,
} from '../utils.js';

const load = (org, vars, headers = new Headers()) => {
  const { context } = createTestContext(vars);
  return getMsmConfig(context, org, headers).then(({ mapping }) => mapping);
};

describe('getMsmConfig', () => {
  beforeEach(setup);
  afterEach(teardown);

  it('maps base/satellite and source/linked rows', async () => {
    mockMsmConfig('o1', [
      { base: 'g', satellite: 'r' },
      { source: 'r', linked: 's' },
      { base: 'g', satellite: '' },
    ]);
    assert.deepEqual([...await load('o1')], [['r', 'g'], ['s', 'r']]);
  });

  it('forwards headers to the admin config endpoint', async () => {
    nock(ADMIN_ORIGIN, { reqheaders: { authorization: 'Bearer t' } })
      .get('/config/o2/').reply(200, {});
    await load('o2', undefined, new Headers({ authorization: 'Bearer t' }));
    assert.ok(nock.isDone());
  });

  it('caches per org', async () => {
    mockMsmConfig('o3', [{ base: 'b', satellite: 's' }]);
    await load('o3');
    assert.equal((await load('o3')).size, 1);
  });

  it('refetches after the default TTL', async () => {
    const clock = sinon.useFakeTimers({ now: 1000, toFake: ['Date'] });
    try {
      mockMsmConfig('o4', []);
      mockMsmConfig('o4', []);
      await load('o4');
      clock.tick(5 * 60 * 1000 + 1);
      await load('o4');
      assert.ok(nock.isDone());
    } finally {
      clock.restore();
    }
  });

  it('honours MSM_CONFIG_TTL_SECONDS', async () => {
    const clock = sinon.useFakeTimers({ now: 1000, toFake: ['Date'] });
    try {
      const vars = { MSM_CONFIG_TTL_SECONDS: '10' };
      mockMsmConfig('o7', []);
      mockMsmConfig('o7', []);
      await load('o7', vars);
      clock.tick(9000);
      await load('o7', vars);
      clock.tick(2000);
      await load('o7', vars);
      assert.ok(nock.isDone());
    } finally {
      clock.restore();
    }
  });

  it('returns an empty mapping, uncached, when the config is unavailable', async () => {
    mockMsmConfig('o5', [], 401);
    mockMsmConfig('o5', [], 401);
    assert.equal((await load('o5')).size, 0);
    assert.equal((await load('o5')).size, 0);
    assert.ok(nock.isDone());
  });

  it('returns the msm-locales rows, cached with the mapping', async () => {
    const rows = [{ site: 's', locale: '/nl-nl' }];
    nock(ADMIN_ORIGIN).get('/config/o8/').reply(200, { 'msm-locales': { data: rows } });
    const { context } = createTestContext();
    assert.deepEqual((await getMsmConfig(context, 'o8', new Headers())).locales, rows);
    assert.deepEqual((await getMsmConfig(context, 'o8', new Headers())).locales, rows);
  });

  it('returns no locales when the config is unavailable', async () => {
    mockMsmConfig('o9', [], 401);
    const { context } = createTestContext();
    assert.deepEqual((await getMsmConfig(context, 'o9', new Headers())).locales, []);
  });

  it('caches a missing (404) config for the TTL', async () => {
    mockMsmConfig('o12', [], 404);
    const { context } = createTestContext();
    assert.equal((await getMsmConfig(context, 'o12', new Headers())).mapping.size, 0);
    assert.equal((await getMsmConfig(context, 'o12', new Headers())).mapping.size, 0);
    assert.ok(nock.isDone());
  });

  for (const status of [429, 500, 503]) {
    it(`fails with 502 when the admin API returns ${status}`, async () => {
      mockMsmConfig(`o10-${status}`, [], status);
      const { context } = createTestContext();
      await assert.rejects(
        getMsmConfig(context, `o10-${status}`, new Headers()),
        (e) => e.statusCode === 502 && e.message.includes(String(status)),
      );
    });
  }

  it('does not send conditional headers to the admin API', async () => {
    nock(ADMIN_ORIGIN, { badheaders: ['if-none-match', 'if-modified-since'] })
      .get('/config/o11/').reply(200, {});
    const headers = new Headers({ 'If-None-Match': '"1"', 'If-Modified-Since': 'x' });
    await load('o11', undefined, headers);
    assert.equal(headers.get('If-None-Match'), '"1"');
    assert.ok(nock.isDone());
  });

  it('tolerates config without an msm sheet', async () => {
    nock(ADMIN_ORIGIN).get('/config/o6/').reply(200, {});
    assert.equal((await load('o6')).size, 0);
  });
});
