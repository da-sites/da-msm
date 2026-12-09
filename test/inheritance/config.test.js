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
import { getMsmMapping } from '../../src/inheritance/config.js';
import {
  ADMIN_ORIGIN, createTestContext, mockMsmConfig, request, setup, teardown,
} from '../utils.js';

const load = (org, vars, headers = new Headers()) => {
  const { context } = createTestContext(request(`/${org}/s/p`), vars);
  return getMsmMapping(context, org, headers);
};

describe('getMsmMapping', () => {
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

  it('tolerates config without an msm sheet', async () => {
    nock(ADMIN_ORIGIN).get('/config/o6/').reply(200, {});
    assert.equal((await load('o6')).size, 0);
  });
});
