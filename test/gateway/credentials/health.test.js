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
import worker from '../../../src/index.js';
import { TRANSLATION_CONFIG } from '../../../src/gateway/shared/config.js';
import {
  ADMIN_ORIGIN, AEM_ADMIN_ORIGIN, bundleManifest, env, execCtx, fakeKv, setup, teardown,
} from '../../utils.js';

const CONNECTORS = { sample: { version: '1.0.0', integrity: 'sha384-abc' } };
const MANIFEST = {
  version: '1.0.0',
  integrity: 'sha384-abc',
  auth: { profile: 'basic', credentials: [{ name: 'apiKey', required: true }, { name: 'region' }] },
};

function config(status, body) {
  nock(AEM_ADMIN_ORIGIN).get('/ping/o/s').reply(200);
  nock(ADMIN_ORIGIN).get(`/source/o/s${TRANSLATION_CONFIG}`).reply(status, body);
}

function manifest() {
  bundleManifest('sample', MANIFEST);
}

function sheet(tables) {
  return Object.fromEntries(Object.entries(tables).map(([k, data]) => [k, { data }]));
}

function get(query, kv = fakeKv(), headers = { Authorization: 'Bearer tok' }) {
  const req = new Request(`https://worker.example/gateway/credential-health${query}`, { headers });
  return worker.fetch(req, env({ CONNECTORS, CREDENTIALS: kv }), execCtx());
}

const record = (field, extra = {}) => ({
  org: 'o', site: 's', connector: 'sample', field, value: 'v', ...extra,
});

describe('GET /gateway/credential-health', () => {
  beforeEach(setup);
  afterEach(teardown);

  it('reports each credential field of each connector', async () => {
    config(200, sheet({
      connectors: [{ id: 'sample' }, { id: 'legacy' }, { id: '' }],
      credentials: [
        { connector: 'sample', field: 'apiKey', id: 'cred_a' },
        { connector: 'sample', field: 'region', id: '' },
        { connector: 'legacy', field: 'token', id: 'cred_b' },
        { connector: 'legacy', field: '', id: 'cred_c' },
      ],
    }));
    manifest();
    const kv = fakeKv({
      'cred:cred_a': record('apiKey'),
      'cred:cred_b': record('token', { site: 'other' }),
    });
    const res = await get('?org=o&site=s', kv);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await res.json(), {
      connectors: {
        sample: { apiKey: { status: 'set' }, region: { status: 'not-set' } },
        legacy: { token: { status: 'invalid' } },
      },
    });
  });

  it('reports an id that is missing or issued for another field as invalid', async () => {
    config(200, sheet({
      connectors: [{ id: 'sample' }],
      credentials: [
        { connector: 'sample', field: 'apiKey', id: 'cred_x' },
        { connector: 'sample', field: 'region', id: 'cred_a' },
      ],
    }));
    manifest();
    const res = await get('?org=o&site=s', fakeKv({ 'cred:cred_a': record('apiKey') }));
    assert.deepEqual((await res.json()).connectors.sample, {
      apiKey: { status: 'invalid' },
      region: { status: 'invalid' },
    });
  });

  it('reports an id that is not a credential id as invalid without reading it', async () => {
    config(200, sheet({
      connectors: [{ id: 'sample' }],
      credentials: [{ connector: 'sample', field: 'apiKey', id: `cred_${'a'.repeat(600)}` }],
    }));
    manifest();
    const kv = {
      get: () => {
        throw new Error('key too long');
      },
    };
    const res = await get('?org=o&site=s', kv);
    assert.deepEqual((await res.json()).connectors.sample, {
      apiKey: { status: 'invalid' },
      region: { status: 'not-set' },
    });
  });

  it('reports a declared credential without a row as not set', async () => {
    config(200, sheet({
      connectors: [{ id: 'sample' }],
      credentials: [{ connector: 'sample', field: 'apiKey', id: 'cred_a' }],
    }));
    manifest();
    const res = await get('?org=o&site=s', fakeKv({ 'cred:cred_a': record('apiKey') }));
    assert.deepEqual((await res.json()).connectors.sample, {
      apiKey: { status: 'set' },
      region: { status: 'not-set' },
    });
  });

  it('reports a pointer without following it', async () => {
    config(200, sheet({ use: [{ site: 'base' }] }));
    const res = await get('?org=o&site=s');
    assert.deepEqual(await res.json(), { use: 'base', connectors: {} });
  });

  it('returns 404 without a config', async () => {
    config(404);
    const res = await get('?org=o&site=s');
    assert.equal(res.status, 404);
    assert.equal((await res.json()).error, 'translation-config-not-found');
  });

  it('returns 403 when the user cannot read the config', async () => {
    config(403);
    const res = await get('?org=o&site=s');
    assert.equal(res.status, 403);
    assert.equal((await res.json()).error, 'translation-config-unreadable');
  });

  it('requires a token, org, and site', async () => {
    assert.equal((await get('?org=o&site=s', fakeKv(), {})).status, 401);
    assert.equal((await get('?org=o')).status, 400);
  });
});
