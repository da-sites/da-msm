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
import oauthClientCredentials from '../../../../src/gateway/egress/auth/oauth-client-credentials.js';
import { setup, teardown } from '../../../utils.js';

const LOGIN = 'https://login.vendor.example.com';
const MANIFEST = {
  egressHosts: ['api.vendor.example.com', 'login.vendor.example.com'],
  auth: {
    profile: 'oauth-client-credentials',
    tokenUrl: `${LOGIN}/oauth/token`,
    credentials: [{ name: 'clientId', required: true }, { name: 'clientSecret', required: true }],
  },
};
const VALUES = { clientId: 'id 1', clientSecret: 's&c=r+t' };
const KEY = 'o/s/lionbridge/clientId=cred_a/clientSecret=cred_b';
const FORM = 'grant_type=client_credentials&client_id=id+1&client_secret=s%26c%3Dr%2Bt';

function signIn(accessToken, { expiresIn = 3600 } = {}) {
  return nock(LOGIN, { badheaders: ['authorization'] })
    .matchHeader('content-type', 'application/x-www-form-urlencoded')
    .matchHeader('accept', 'application/json')
    .post('/oauth/token', FORM)
    .reply(200, {
      access_token: accessToken,
      token_type: 'Bearer',
      expires_in: expiresIn,
      refresh_token: 'r1',
      scope: 'jobs',
    });
}

function get(manifest = MANIFEST, {
  values = VALUES, key = KEY, deadline = Date.now() + 5000,
} = {}) {
  return oauthClientCredentials(manifest, values, key, deadline);
}

async function rejects(promise, status, code) {
  await assert.rejects(promise, (e) => e.status === status && e.code === code);
}

function withAuth(auth) {
  return { ...MANIFEST, auth: { ...MANIFEST.auth, ...auth } };
}

describe('oauth-client-credentials', () => {
  beforeEach(setup);
  afterEach(() => {
    sinon.restore();
    teardown();
  });

  it('signs in with a client_credentials form and caches the token', async () => {
    const scope = signIn('t1');
    const first = await get();
    assert.deepEqual(first.headers, { Authorization: 'Bearer t1' });
    assert.equal(first.renew, null);
    assert.ok(scope.isDone());
    const second = await get();
    assert.deepEqual(second.headers, { Authorization: 'Bearer t1' });
    assert.equal(typeof second.renew, 'function');
  });

  it('renews a cached token once the vendor rejects it', async () => {
    signIn('t1');
    await get();
    const cached = await get();
    signIn('t2');
    assert.deepEqual(await cached.renew(), { Authorization: 'Bearer t2' });
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t2' });
  });

  it('signs in again 60 seconds before the token expires, without a refresh', async () => {
    const now = Date.now();
    const clock = sinon.stub(Date, 'now').returns(now);
    signIn('t1', { expiresIn: 120 });
    await get();
    clock.returns(now + 59 * 1000);
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t1' });
    clock.returns(now + 61 * 1000);
    signIn('t2', { expiresIn: 120 });
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t2' });
    assert.ok(nock.isDone());
  });

  it('uses a token without a usable expires_in for one call only', async () => {
    nock(LOGIN).post('/oauth/token').reply(200, { access_token: 't1' });
    signIn('t2', { expiresIn: 30 });
    signIn('t3');
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t1' });
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t2' });
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t3' });
  });

  it('maps a 4xx sign-in to vendor-sign-in-required and does not cache failures', async () => {
    nock(LOGIN).post('/oauth/token').reply(401, { error: 'invalid_client' });
    await rejects(get(), 409, 'vendor-sign-in-required');
    nock(LOGIN).post('/oauth/token').reply(400, { error: 'invalid_grant' });
    await rejects(get(), 409, 'vendor-sign-in-required');
    signIn('t1');
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t1' });
  });

  [
    ['a 5xx', (s) => s.reply(503)],
    ['a body that is not JSON', (s) => s.reply(200, 'nope')],
    ['no access token', (s) => s.reply(200, { token_type: 'Bearer', expires_in: 3600 })],
    ['an empty access token', (s) => s.reply(200, { access_token: '' })],
    ['a body over 64 KB', (s) => s.reply(200, 'x'.repeat(65 * 1024))],
  ].forEach(([name, reply]) => {
    it(`maps ${name} on sign-in to auth-failed without echoing credentials`, async () => {
      reply(nock(LOGIN).post('/oauth/token'));
      await assert.rejects(get(), (e) => e.status === 502 && e.code === 'auth-failed'
        && !e.message.includes(VALUES.clientSecret) && !e.message.includes(VALUES.clientId));
    });
  });

  it('times out a sign-in at the deadline', async () => {
    await rejects(get(MANIFEST, { deadline: Date.now() - 1 }), 504, 'vendor-timeout');
  });

  it('denies a token URL outside egressHosts', async () => {
    await rejects(get(withAuth({ tokenUrl: 'https://evil.example.com/oauth/token' })), 403, 'egress-denied');
    await rejects(get({ ...MANIFEST, egressHosts: ['api.vendor.example.com'] }), 403, 'egress-denied');
  });

  it('needs tokenUrl', async () => {
    await rejects(get(withAuth({ tokenUrl: undefined })), 501, 'auth-profile-unsupported');
  });

  it('needs clientId and clientSecret by name', async () => {
    await rejects(get(MANIFEST, { values: { clientSecret: 's' } }), 409, 'secret-missing');
    await rejects(get(MANIFEST, { values: { clientId: 'i', clientSecret: '' } }), 409, 'secret-missing');
    await rejects(get(MANIFEST, { values: { a: 'i', b: 's' } }), 409, 'secret-missing');
  });
});
