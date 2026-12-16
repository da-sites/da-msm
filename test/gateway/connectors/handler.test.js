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
import worker from '../../../src/index.js';
import {
  env, execCtx, request, setup, teardown,
} from '../../utils.js';

const CONNECTORS = {
  sample: { version: '1.0.0', integrity: 'sha384-abc' },
};

describe('GET /gateway/connectors', () => {
  beforeEach(setup);
  afterEach(teardown);

  it('returns the allowed connectors', async () => {
    const res = await worker.fetch(request('/gateway/connectors'), env({ CONNECTORS }), execCtx());
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Content-Type'), 'application/json');
    assert.equal(res.headers.get('Cache-Control'), 'public, max-age=300');
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');
    assert.deepEqual(await res.json(), { connectors: CONNECTORS });
  });

  it('does not require a token', async () => {
    const req = new Request('https://worker.example/gateway/connectors');
    const res = await worker.fetch(req, env({ CONNECTORS }), execCtx());
    assert.equal(res.status, 200);
  });

  it('returns an empty map when no connectors are configured', async () => {
    const res = await worker.fetch(request('/gateway/connectors'), env(), execCtx());
    assert.deepEqual(await res.json(), { connectors: {} });
  });

  it('returns url entries only when ALLOW_CONNECTOR_URLS is on', async () => {
    const connectors = {
      ...CONNECTORS,
      smartling: { version: '2.0.0', url: 'http://localhost:3000/' },
    };
    const off = await worker.fetch(request('/gateway/connectors'), env({ CONNECTORS: connectors }), execCtx());
    assert.deepEqual(await off.json(), { connectors: CONNECTORS });
    const on = await worker.fetch(
      request('/gateway/connectors'),
      env({ CONNECTORS: connectors, ALLOW_CONNECTOR_URLS: 'true' }),
      execCtx(),
    );
    assert.deepEqual(await on.json(), { connectors });
  });

  it('answers a CORS preflight', async () => {
    const req = request('/gateway/connectors', { method: 'OPTIONS' });
    const res = await worker.fetch(req, env(), execCtx());
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');
    assert.equal(res.headers.get('Access-Control-Allow-Headers'), 'Authorization, Content-Type');
  });

  it('rejects other methods with the gateway error shape', async () => {
    const req = request('/gateway/connectors', { method: 'POST' });
    const res = await worker.fetch(req, env(), execCtx());
    assert.equal(res.status, 405);
    assert.equal(res.headers.get('Allow'), 'GET, OPTIONS');
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');
    assert.deepEqual(await res.json(), {
      error: 'method-not-allowed',
      message: 'POST is not allowed',
    });
  });

  it('rejects a method named like an inherited property', async () => {
    const req = request('/gateway/connectors', { method: 'constructor' });
    const res = await worker.fetch(req, env(), execCtx());
    assert.equal(res.status, 405);
  });
});
