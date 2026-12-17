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
import { canWrite } from '../../../src/gateway/shared/backend.js';
import {
  ADMIN_ORIGIN, AEM_ADMIN_ORIGIN, AEM_API_ORIGIN, env, setup, teardown,
} from '../../utils.js';

const PATH = '/.da/loc/config/translation.json';

function ping(org, site, helix6) {
  return nock(AEM_ADMIN_ORIGIN)
    .get(`/ping/${org}/${site}`)
    .reply(200, 'ok', helix6 ? { 'x-api-upgrade-available': 'true' } : {});
}

function daHead(org, site, status, actions) {
  return nock(ADMIN_ORIGIN, { reqheaders: { authorization: 'Bearer tok' } })
    .head(`/source/${org}/${site}${PATH}`)
    .reply(status, '', actions ? { 'x-da-actions': `/${org}/${site}${PATH}=${actions}` } : {});
}

function aemStatus(org, site, status, body) {
  return nock(AEM_API_ORIGIN, { reqheaders: { authorization: 'Bearer tok' } })
    .get(`/${org}/sites/${site}/status${PATH}`)
    .reply(status, body);
}

describe('gateway backend', () => {
  beforeEach(setup);
  afterEach(teardown);

  describe('Helix 5', () => {
    it('allows write from x-da-actions', async () => {
      ping('o', 's', false);
      daHead('o', 's', 200, 'read,write');
      assert.equal(await canWrite(env(), 'tok', 'o', 's', PATH), true);
    });

    it('reads x-da-actions on a missing file', async () => {
      ping('o', 's', false);
      daHead('o', 's', 404, 'read,write');
      assert.equal(await canWrite(env(), 'tok', 'o', 's', PATH), true);
    });

    it('denies read-only access, a 403, and a missing header', async () => {
      ping('o', 's', false);
      daHead('o', 's', 200, 'read');
      daHead('o', 's', 403);
      daHead('o', 's', 404);
      assert.equal(await canWrite(env(), 'tok', 'o', 's', PATH), false);
      assert.equal(await canWrite(env(), 'tok', 'o', 's', PATH), false);
      assert.equal(await canWrite(env(), 'tok', 'o', 's', PATH), false);
    });

    it('turns an unexpected status into backend-error', async () => {
      ping('o', 's', false);
      daHead('o', 's', 429);
      await assert.rejects(canWrite(env(), 'tok', 'o', 's', PATH), { status: 502, code: 'backend-error' });
    });

    it('turns a 401 into unauthenticated', async () => {
      ping('o', 's', false);
      daHead('o', 's', 401);
      await assert.rejects(canWrite(env(), 'tok', 'o', 's', PATH), { status: 401, code: 'unauthenticated' });
    });

    it('turns a 5xx or a network error into backend-error', async () => {
      ping('o', 's', false);
      daHead('o', 's', 503);
      await assert.rejects(canWrite(env(), 'tok', 'o', 's', PATH), { status: 502, code: 'backend-error' });
      nock(ADMIN_ORIGIN).head(`/source/o/s${PATH}`).replyWithError('boom');
      await assert.rejects(canWrite(env(), 'tok', 'o', 's', PATH), { status: 502, code: 'backend-error' });
    });
  });

  describe('Helix 6', () => {
    it('allows write from the preview permissions', async () => {
      ping('o', 's', true);
      aemStatus('o', 's', 200, { preview: { permissions: ['read', 'write'] } });
      assert.equal(await canWrite(env(), 'tok', 'o', 's', PATH), true);
    });

    it('denies without preview write or on a 403', async () => {
      ping('o', 's', true);
      aemStatus('o', 's', 200, { preview: { permissions: ['read'] } });
      aemStatus('o', 's', 200, {});
      aemStatus('o', 's', 403);
      assert.equal(await canWrite(env(), 'tok', 'o', 's', PATH), false);
      assert.equal(await canWrite(env(), 'tok', 'o', 's', PATH), false);
      assert.equal(await canWrite(env(), 'tok', 'o', 's', PATH), false);
    });

    it('turns an unexpected status into backend-error', async () => {
      ping('o', 's', true);
      aemStatus('o', 's', 404);
      await assert.rejects(canWrite(env(), 'tok', 'o', 's', PATH), { status: 502, code: 'backend-error' });
    });

    it('turns a non-JSON status body into backend-error without leaking it', async () => {
      ping('o', 's', true);
      aemStatus('o', 's', 200, 'alice@example.com');
      await assert.rejects(
        canWrite(env(), 'tok', 'o', 's', PATH),
        (e) => e.status === 502 && e.code === 'backend-error' && !e.message.includes('alice@example.com'),
      );
    });
  });

  describe('detection', () => {
    it('is cached per site', async () => {
      ping('o', 's', true);
      aemStatus('o', 's', 200, { preview: { permissions: ['write'] } });
      aemStatus('o', 's', 200, { preview: { permissions: ['write'] } });
      await canWrite(env(), 'tok', 'o', 's', PATH);
      await canWrite(env(), 'tok', 'o', 's', PATH);
      assert.ok(nock.isDone());
    });

    it('fails with backend-error and is retried on the next call', async () => {
      nock(AEM_ADMIN_ORIGIN).get('/ping/o/s').reply(500);
      await assert.rejects(canWrite(env(), 'tok', 'o', 's', PATH), { status: 502, code: 'backend-error' });
      ping('o', 's', false);
      daHead('o', 's', 200, 'write');
      assert.equal(await canWrite(env(), 'tok', 'o', 's', PATH), true);
    });

    it('is detected again after one hour', async () => {
      const clock = sinon.useFakeTimers({ now: 1000, toFake: ['Date'] });
      try {
        ping('o', 's', false);
        daHead('o', 's', 200, 'write');
        daHead('o', 's', 200, 'write');
        await canWrite(env(), 'tok', 'o', 's', PATH);
        clock.tick(60 * 60 * 1000 - 1);
        await canWrite(env(), 'tok', 'o', 's', PATH);
        ping('o', 's', true);
        aemStatus('o', 's', 200, { preview: { permissions: ['write'] } });
        clock.tick(1);
        assert.equal(await canWrite(env(), 'tok', 'o', 's', PATH), true);
        assert.ok(nock.isDone());
      } finally {
        clock.restore();
      }
    });
  });
});
