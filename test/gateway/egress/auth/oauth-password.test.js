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
import oauthPassword from '../../../../src/gateway/egress/auth/oauth-password.js';
import { cachedToken } from '../../../../src/gateway/egress/auth/token-cache.js';
import { setup, teardown } from '../../../utils.js';

const LOGIN = 'https://login.vendor.example.com';
const MANIFEST = {
  egressHosts: ['api.vendor.example.com', 'login.vendor.example.com'],
  auth: {
    profile: 'oauth-password',
    tokenUrl: `${LOGIN}/oauth/token`,
    credentials: [
      { name: 'clientId', required: true },
      { name: 'clientSecret', required: true },
      { name: 'username', required: true },
      { name: 'password', required: true },
    ],
  },
};
const VALUES = {
  clientId: 'id:1 é', clientSecret: 's&c=r+t', username: 'user@x.com', password: 'p&ss w=rd',
};
const KEY = 'o/s/globallink/clientId=cred_a/clientSecret=cred_b/password=cred_d/username=cred_c';
const BASIC = `Basic ${Buffer.from('id%3A1+%C3%A9:s%26c%3Dr%2Bt').toString('base64')}`;
const FORM = 'grant_type=password&username=user%40x.com&password=p%26ss+w%3Drd';

function tokenBody(accessToken, { expiresIn = 3600, refreshToken = 'r1' } = {}) {
  return {
    access_token: accessToken,
    token_type: 'Bearer',
    expires_in: expiresIn,
    ...(refreshToken === undefined ? {} : { refresh_token: refreshToken }),
  };
}

function signIn(accessToken, opts, origin = LOGIN) {
  return nock(origin)
    .matchHeader('authorization', BASIC)
    .matchHeader('content-type', 'application/x-www-form-urlencoded')
    .matchHeader('accept', 'application/json')
    .post('/oauth/token', FORM)
    .reply(200, tokenBody(accessToken, opts));
}

function refresh(refreshToken) {
  return nock(LOGIN)
    .matchHeader('authorization', BASIC)
    .matchHeader('content-type', 'application/x-www-form-urlencoded')
    .post('/oauth/token', `grant_type=refresh_token&refresh_token=${refreshToken}`);
}

function get(manifest = MANIFEST, {
  values = VALUES, key = KEY, deadline = Date.now() + 5000,
} = {}) {
  return oauthPassword(manifest, values, key, deadline, undefined);
}

async function rejects(promise, status, code) {
  await assert.rejects(promise, (e) => e.status === status && e.code === code);
}

function withAuth(auth) {
  return { ...MANIFEST, auth: { ...MANIFEST.auth, ...auth } };
}

describe('oauth-password', () => {
  beforeEach(setup);
  afterEach(() => {
    sinon.restore();
    teardown();
  });

  it('signs in with a password form and client_secret_basic, and caches the token', async () => {
    const scope = signIn('t1');
    const first = await get();
    assert.deepEqual(first.headers, { Authorization: 'Bearer t1' });
    assert.equal(first.renew, null);
    assert.ok(scope.isDone());
    const second = await get();
    assert.deepEqual(second.headers, { Authorization: 'Bearer t1' });
    assert.equal(typeof second.renew, 'function');
    assert.ok(cachedToken(KEY));
  });

  it('renews a cached token once the vendor rejects it', async () => {
    signIn('t1');
    await get();
    const cached = await get();
    signIn('t2');
    assert.deepEqual(await cached.renew(), { Authorization: 'Bearer t2' });
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t2' });
  });

  it('refreshes an expired token and keeps the refresh token when none comes back', async () => {
    const now = Date.now();
    const clock = sinon.stub(Date, 'now').returns(now);
    signIn('t1', { expiresIn: 120 });
    await get();
    clock.returns(now + 59 * 1000);
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t1' });
    clock.returns(now + 61 * 1000);
    refresh('r1').reply(200, tokenBody('t2', { expiresIn: 120, refreshToken: undefined }));
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t2' });
    clock.returns(now + 122 * 1000);
    refresh('r1').reply(200, tokenBody('t3', { refreshToken: 'r2' }));
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t3' });
    assert.ok(nock.isDone());
  });

  it('signs in again when the refresh fails', async () => {
    const now = Date.now();
    const clock = sinon.stub(Date, 'now').returns(now);
    signIn('t1', { expiresIn: 120 });
    await get();
    clock.returns(now + 61 * 1000);
    refresh('r1').reply(400, { error: 'invalid_grant' });
    signIn('t2', { expiresIn: 120 });
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t2' });
    clock.returns(now + 200 * 1000);
    refresh('r1').reply(200, 'nope');
    signIn('t3');
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t3' });
    assert.ok(nock.isDone());
  });

  it('signs in again when the token has no refresh token', async () => {
    const now = Date.now();
    const clock = sinon.stub(Date, 'now').returns(now);
    signIn('t1', { expiresIn: 120, refreshToken: undefined });
    await get();
    clock.returns(now + 61 * 1000);
    signIn('t2');
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t2' });
    assert.ok(nock.isDone());
  });

  it('stops when the refresh passes the deadline', async () => {
    const now = Date.now();
    const clock = sinon.stub(Date, 'now').returns(now);
    signIn('t1', { expiresIn: 120 });
    await get();
    clock.returns(now + 61 * 1000);
    await rejects(get(MANIFEST, { deadline: now }), 504, 'vendor-timeout');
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
    ['a network error', (s) => s.replyWithError('boom')],
  ].forEach(([name, reply]) => {
    it(`maps ${name} on sign-in to auth-failed without echoing credentials`, async () => {
      reply(nock(LOGIN).post('/oauth/token'));
      await assert.rejects(get(), (e) => e.status === 502 && e.code === 'auth-failed'
        && Object.values(VALUES).every((value) => !e.message.includes(value)));
    });
  });

  it('times out a sign-in at the deadline', async () => {
    await rejects(get(MANIFEST, { deadline: Date.now() - 1 }), 504, 'vendor-timeout');
  });

  it('denies a token URL outside egressHosts', async () => {
    await rejects(get(withAuth({ tokenUrl: 'https://evil.example.com/oauth/token' })), 403, 'egress-denied');
    await rejects(get(withAuth({ tokenUrl: 'http://login.vendor.example.com/oauth/token' })), 403, 'egress-denied');
    await rejects(get({ ...MANIFEST, egressHosts: ['api.vendor.example.com'] }), 403, 'egress-denied');
  });

  it('needs tokenUrl', async () => {
    await rejects(get(withAuth({ tokenUrl: undefined })), 501, 'auth-profile-unsupported');
    await rejects(get(withAuth({ tokenUrl: 7 })), 501, 'auth-profile-unsupported');
  });

  it('needs clientId, clientSecret, username, and password by name', async () => {
    await Promise.all(Object.keys(VALUES).map(async (name) => {
      await rejects(get(MANIFEST, { values: { ...VALUES, [name]: undefined } }), 409, 'secret-missing');
      await rejects(get(MANIFEST, { values: { ...VALUES, [name]: '' } }), 409, 'secret-missing');
    }));
    assert.equal(nock.pendingMocks().length, 0);
  });

  describe('{{host}} in tokenUrl', () => {
    const MANIFEST_HOST = {
      ...MANIFEST,
      egressHosts: ['*.transperfect.com'],
      auth: {
        ...MANIFEST.auth,
        tokenUrl: 'https://{{host}}/oauth/token',
        credentials: [...MANIFEST.auth.credentials, { name: 'host', required: true }],
      },
    };
    const GL2 = 'https://gl2.transperfect.com';
    const HOST_KEY = `${KEY}/host=cred_h`;

    function at(host, opts = {}) {
      return get(MANIFEST_HOST, { values: { ...VALUES, host }, key: HOST_KEY, ...opts });
    }

    it('fills the host credential and caches under the credential key', async () => {
      const scope = signIn('t1', {}, GL2);
      assert.deepEqual((await at('gl2.transperfect.com')).headers, { Authorization: 'Bearer t1' });
      assert.ok(scope.isDone());
      assert.ok(cachedToken(HOST_KEY));
      assert.deepEqual((await at('gl2.transperfect.com')).headers, { Authorization: 'Bearer t1' });
    });

    it('lowercases the host credential', async () => {
      const scope = signIn('t1', {}, GL2);
      assert.deepEqual((await at('GL2.TransPerfect.com')).headers, { Authorization: 'Bearer t1' });
      assert.ok(scope.isDone());
    });

    it('signs in again when the host credential id changes', async () => {
      signIn('t2', {}, GL2);
      signIn('t3', {}, 'https://gl3.transperfect.com');
      assert.deepEqual((await at('gl2.transperfect.com')).headers, { Authorization: 'Bearer t2' });
      const changed = { key: `${KEY}/host=cred_i` };
      assert.deepEqual((await at('gl3.transperfect.com', changed)).headers, { Authorization: 'Bearer t3' });
      assert.deepEqual((await at('gl2.transperfect.com')).headers, { Authorization: 'Bearer t2' });
      assert.ok(nock.isDone());
    });

    it('refreshes at the stored host', async () => {
      const now = Date.now();
      const clock = sinon.stub(Date, 'now').returns(now);
      signIn('t1', { expiresIn: 120 }, GL2);
      await at('gl2.transperfect.com');
      clock.returns(now + 61 * 1000);
      nock(GL2).matchHeader('authorization', BASIC)
        .post('/oauth/token', 'grant_type=refresh_token&refresh_token=r1')
        .reply(200, tokenBody('t2'));
      assert.deepEqual((await at('gl2.transperfect.com')).headers, { Authorization: 'Bearer t2' });
    });

    it('needs the host credential', async () => {
      await rejects(at(undefined), 409, 'secret-missing');
      await rejects(at(''), 409, 'secret-missing');
      assert.equal(nock.pendingMocks().length, 0);
    });

    [
      'https://gl2.transperfect.com',
      'gl2.transperfect.com:8443',
      'gl2.transperfect.com/oauth',
      'user@gl2.transperfect.com',
      'gl2.transperfect.com.',
      ' gl2.transperfect.com',
      'gl2 .transperfect.com',
      'gl2',
      '-gl2.transperfect.com',
      'gl2-.transperfect.com',
      'gl2..transperfect.com',
      'gl_2.transperfect.com',
      '10.0.0.1',
      '1.2',
      '[::1]',
      'xn--a.transperfect.com',
      'gl2.0x7f',
      `${'a'.repeat(64)}.transperfect.com`,
      `${'a.'.repeat(120)}transperfect.com`,
    ].forEach((host) => {
      it(`rejects the host credential ${JSON.stringify(host)} without echoing it`, async () => {
        await assert.rejects(at(host), (e) => e.status === 409 && e.code === 'secret-invalid'
          && !e.message.includes(host.trim()));
      });
    });

    it('denies a stored host outside egressHosts without echoing it', async () => {
      await Promise.all(['evil.example.com', 'transperfect.com', 'gl2.transperfect.local'].map(
        (host) => assert.rejects(at(host), (e) => e.status === 403 && e.code === 'egress-denied'
          && !e.message.includes(host)),
      ));
      assert.equal(nock.pendingMocks().length, 0);
    });

    it('does not need a host credential for a static tokenUrl', async () => {
      signIn('t1');
      assert.deepEqual((await get(MANIFEST, { values: { ...VALUES, host: 'evil.example.com' } })).headers, { Authorization: 'Bearer t1' });
    });

    [
      'https://{{clientId}}/oauth/token',
      'https://{{host}}.evil.com/oauth/token',
      'https://api.{{host}}/oauth/token',
      'https://{{host}}:8443/oauth/token',
      'https://{{host}}',
      'http://{{host}}/oauth/token',
      'https://{{host}}/oauth/{{username}}',
      'https://{{host}}/oauth/token?{{host}}',
      'https://login.vendor.example.com/{{host}}/token',
      'https://login.vendor.example.com/token?user={{username}}',
      '{{host}}/oauth/token',
    ].forEach((tokenUrl) => {
      it(`rejects ${tokenUrl}`, async () => {
        const manifest = { ...MANIFEST_HOST, auth: { ...MANIFEST_HOST.auth, tokenUrl } };
        await rejects(get(manifest, { values: { ...VALUES, host: 'gl2.transperfect.com' } }), 501, 'auth-profile-unsupported');
      });
    });
  });
});
