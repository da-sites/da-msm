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
import { GatewayError, gatewayRoute, AUDIT_FIELDS } from '../../../src/gateway/shared/response.js';

function logger() {
  const lines = { info: [], error: [] };
  return {
    lines,
    context: {
      log: {
        info: (...args) => lines.info.push(args),
        error: (...args) => lines.error.push(args),
      },
    },
  };
}

function info(method = 'POST', url = 'https://worker.example/gateway/credentials/cred_secret?org=o') {
  return { request: new Request(url, { method }) };
}

describe('gatewayRoute audit', () => {
  it('writes no log line without the audit option', async () => {
    const { context, lines } = logger();
    const route = gatewayRoute({
      POST: async (ctx, i) => {
        assert.equal(i.audit, undefined);
        return new Response('ok');
      },
    });
    await route(context, info());
    assert.deepEqual(lines.info, []);
  });

  it('writes no log line for a GatewayError without the audit option', async () => {
    const { context, lines } = logger();
    const route = gatewayRoute({
      POST: async () => {
        throw new GatewayError(400, 'invalid', 'bad');
      },
    });
    assert.equal((await route(context, info())).status, 400);
    assert.deepEqual(lines.info, []);
  });

  it('writes one line on success', async () => {
    const { context, lines } = logger();
    const route = gatewayRoute({
      POST: async (ctx, { audit: a }) => {
        Object.assign(a, {
          org: 'o',
          vendorStatus: 200,
          version: null,
        });
        return new Response('ok', { status: 201 });
      },
    }, { audit: 'egress' });
    const res = await route(context, info());
    assert.equal(res.status, 201);
    assert.equal(lines.info.length, 1);
    const entry = JSON.parse(lines.info[0][0]);
    assert.equal(typeof entry.durationMs, 'number');
    delete entry.durationMs;
    assert.deepEqual(entry, {
      event: 'egress', method: 'POST', status: 201, org: 'o', vendorStatus: 200, version: null,
    });
  });

  it('writes the GatewayError status and code', async () => {
    const { context, lines } = logger();
    const route = gatewayRoute({
      POST: async (ctx, { audit: a }) => {
        Object.assign(a, {
          connector: 'sample',
        });
        throw new GatewayError(403, 'forbidden', 'secret message');
      },
    }, { audit: 'egress' });
    const res = await route(context, info());
    assert.equal(res.status, 403);
    assert.equal(lines.info.length, 1);
    const entry = JSON.parse(lines.info[0][0]);
    assert.equal(entry.status, 403);
    assert.equal(entry.error, 'forbidden');
    assert.equal(entry.connector, 'sample');
    assert.ok(!lines.info[0][0].includes('secret message'));
  });

  it('writes 500 internal-error for an unexpected error', async () => {
    const { context, lines } = logger();
    const failure = new Error('boom');
    const route = gatewayRoute({
      POST: async () => {
        throw failure;
      },
    }, { audit: 'egress' });
    const res = await route(context, info());
    assert.equal(res.status, 500);
    assert.equal(lines.info.length, 1);
    const entry = JSON.parse(lines.info[0][0]);
    assert.equal(entry.status, 500);
    assert.equal(entry.error, 'internal-error');
    assert.ok(!lines.info[0][0].includes('boom'));
  });

  it('drops keys outside the allow list and non-primitive values', async () => {
    const { context, lines } = logger();
    const route = gatewayRoute({
      POST: async (ctx, { audit: a }) => {
        Object.assign(a, {
          org: 'o',
          token: 'secret-token',
          status: 999,
          site: { nested: true },
          configSite: ['a'],
          vendorHost: undefined,
          authProfile: true,
          vendorMethod: 'GET',
        });
        return new Response('ok');
      },
    }, { audit: 'egress' });
    await route(context, info());
    const entry = JSON.parse(lines.info[0][0]);
    delete entry.durationMs;
    assert.deepEqual(entry, {
      event: 'egress', method: 'POST', status: 200, org: 'o', vendorMethod: 'GET',
    });
  });

  it('exports the allow list', () => {
    assert.deepEqual(AUDIT_FIELDS, [
      'org', 'site', 'configSite', 'connector', 'version',
      'vendorMethod', 'vendorHost', 'vendorStatus', 'authProfile',
    ]);
  });

  it('does not audit preflight or 405', async () => {
    const { context, lines } = logger();
    const route = gatewayRoute({ POST: async () => new Response('ok') }, { audit: 'egress' });
    assert.equal((await route(context, info('OPTIONS'))).status, 204);
    assert.equal((await route(context, info('GET'))).status, 405);
    assert.deepEqual(lines.info, []);
  });
});

describe('gatewayRoute unhandled error log', () => {
  it('logs the method and error without the path', async () => {
    const { context, lines } = logger();
    const failure = new Error('boom');
    const route = gatewayRoute({
      DELETE: async () => {
        throw failure;
      },
    });
    await route(context, info('DELETE'));
    assert.deepEqual(lines.error, [['unhandled gateway error: DELETE', failure]]);
  });

  it('adds the route name when audit is set', async () => {
    const { context, lines } = logger();
    const failure = new Error('boom');
    const route = gatewayRoute({
      POST: async () => {
        throw failure;
      },
    }, { audit: 'egress' });
    await route(context, info());
    assert.deepEqual(lines.error, [['unhandled gateway error: POST egress', failure]]);
  });
});
