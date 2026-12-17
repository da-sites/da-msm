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
import tokenExchange from '../../../../src/gateway/egress/auth/token-exchange.js';
import { clearTokenCache } from '../../../../src/gateway/egress/auth/token-cache.js';
import { setup, teardown } from '../../../utils.js';

const VENDOR = 'https://api.vendor.example.com';
const MANIFEST = {
  egressHosts: ['api.vendor.example.com'],
  auth: {
    profile: 'token-exchange',
    tokenUrl: `${VENDOR}/auth/authenticate`,
    credentials: [{ name: 'user', required: true }, { name: 'secret', required: true }],
    tokenRequest: { body: { userIdentifier: '{{user}}', userSecret: '{{secret}}', nested: ['{{user}}', 1] } },
    tokenResponse: {
      accessToken: '/response/data/accessToken',
      expiresIn: '/response/data/expiresIn',
      refreshToken: '/response/data/refreshToken',
    },
    refresh: { url: `${VENDOR}/auth/refresh`, body: { refreshToken: '{{refreshToken}}' } },
  },
};
const VALUES = { user: 'u', secret: 's' };
const KEY = 'o/s/smartling/secret=cred_b/user=cred_a';
const SIGN_IN = { userIdentifier: 'u', userSecret: 's', nested: ['u', 1] };

function tokenBody(accessToken, { expiresIn = 480, refreshToken = 'r1' } = {}) {
  return { response: { data: { accessToken, expiresIn, refreshToken } } };
}

function signIn(accessToken, opts, body = SIGN_IN) {
  return nock(VENDOR).post('/auth/authenticate', body).reply(200, tokenBody(accessToken, opts));
}

function get(manifest = MANIFEST, {
  values = VALUES, key = KEY, deadline = Date.now() + 5000,
} = {}) {
  return tokenExchange(manifest, values, key, deadline);
}

async function rejects(promise, status, code) {
  await assert.rejects(promise, (e) => e.status === status && e.code === code);
}

function withAuth(auth) {
  return { ...MANIFEST, auth: { ...MANIFEST.auth, ...auth } };
}

describe('token-exchange', () => {
  beforeEach(setup);
  afterEach(() => {
    sinon.restore();
    teardown();
  });

  it('signs in with the filled body and caches the token', async () => {
    const scope = signIn('t1');
    const first = await get();
    assert.deepEqual(first.headers, { Authorization: 'Bearer t1' });
    assert.equal(first.renew, null);
    assert.ok(scope.isDone());
    const second = await get();
    assert.deepEqual(second.headers, { Authorization: 'Bearer t1' });
    assert.equal(typeof second.renew, 'function');
  });

  it('keeps tokens apart by key', async () => {
    signIn('t1');
    signIn('t2');
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t1' });
    assert.deepEqual((await get(MANIFEST, { key: 'o/s/smartling/other' })).headers, { Authorization: 'Bearer t2' });
  });

  it('shares one sign-in between parallel calls', async () => {
    const scope = signIn('t1');
    const results = await Promise.all([get(), get(), get()]);
    assert.ok(scope.isDone());
    results.forEach((r) => assert.deepEqual(r.headers, { Authorization: 'Bearer t1' }));
  });

  it('does not keep a token without a usable lifetime', async () => {
    signIn('t1', { expiresIn: null });
    signIn('t2', { expiresIn: 30 });
    signIn('t3', { expiresIn: 'soon' });
    signIn('t4');
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t1' });
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t2' });
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t3' });
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t4' });
  });

  it('refreshes an expired token and keeps the refresh token when none comes back', async () => {
    const now = Date.now();
    const clock = sinon.stub(Date, 'now').returns(now);
    signIn('t1', { expiresIn: 120 });
    await get();
    clock.returns(now + 61 * 1000);
    nock(VENDOR).post('/auth/refresh', { refreshToken: 'r1' })
      .reply(200, tokenBody('t2', { expiresIn: 120, refreshToken: '' }));
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t2' });
    clock.returns(now + 122 * 1000);
    nock(VENDOR).post('/auth/refresh', { refreshToken: 'r1' }).reply(200, tokenBody('t3'));
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t3' });
  });

  it('signs in again when the refresh fails or is not configured', async () => {
    const now = Date.now();
    const clock = sinon.stub(Date, 'now').returns(now);
    signIn('t1', { expiresIn: 120 });
    await get();
    clock.returns(now + 61 * 1000);
    nock(VENDOR).post('/auth/refresh').reply(401);
    signIn('t2', { expiresIn: 120 });
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t2' });
    clock.returns(now + 200 * 1000);
    signIn('t3', { expiresIn: 120 });
    assert.deepEqual((await get(withAuth({ refresh: undefined }))).headers, { Authorization: 'Bearer t3' });
  });

  it('stops when the refresh passes the deadline', async () => {
    const now = Date.now();
    const clock = sinon.stub(Date, 'now').returns(now);
    signIn('t1', { expiresIn: 120 });
    await get();
    clock.returns(now + 61 * 1000);
    await rejects(get(MANIFEST, { deadline: now }), 504, 'vendor-timeout');
  });

  it('renews a cached token once the vendor rejects it', async () => {
    signIn('t1');
    await get();
    const cached = await get();
    signIn('t2');
    assert.deepEqual(await cached.renew(), { Authorization: 'Bearer t2' });
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t2' });
  });

  it('shares a renewal that is already running', async () => {
    signIn('t1');
    await get();
    const [a, b] = await Promise.all([get(), get()]);
    const scope = signIn('t2');
    const headers = await Promise.all([a.renew(), b.renew()]);
    assert.ok(scope.isDone());
    headers.forEach((h) => assert.deepEqual(h, { Authorization: 'Bearer t2' }));
  });

  it('renews with a token another call already renewed', async () => {
    signIn('t1');
    await get();
    const [a, b] = await Promise.all([get(), get()]);
    signIn('t2');
    assert.deepEqual(await a.renew(), { Authorization: 'Bearer t2' });
    assert.deepEqual(await b.renew(), { Authorization: 'Bearer t2' });
  });

  it('does not keep a token that a newer sign-in replaced', async () => {
    signIn('t1');
    await get();
    const cached = await get();
    nock(VENDOR).post('/auth/authenticate').delay(50).reply(200, tokenBody('t2'));
    const renewal = cached.renew();
    clearTokenCache();
    signIn('t3');
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t3' });
    assert.deepEqual(await renewal, { Authorization: 'Bearer t2' });
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t3' });
  });

  it('maps a 4xx sign-in to vendor-sign-in-required and does not cache failures', async () => {
    nock(VENDOR).post('/auth/authenticate').reply(401, { error: 'bad' });
    await rejects(get(), 409, 'vendor-sign-in-required');
    signIn('t1');
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t1' });
  });

  [
    ['a 5xx', (s) => s.reply(500)],
    ['a redirect', (s) => s.reply(302, '', { Location: 'https://elsewhere.example.com' })],
    ['a body that is not JSON', (s) => s.reply(200, 'nope')],
    ['no access token', (s) => s.reply(200, { response: { data: {} } })],
    ['a body over 64 KB', (s) => s.reply(200, 'x'.repeat(65 * 1024))],
    ['a network error', (s) => s.replyWithError('boom')],
  ].forEach(([name, reply]) => {
    it(`maps ${name} on sign-in to auth-failed`, async () => {
      reply(nock(VENDOR).post('/auth/authenticate'));
      await rejects(get(), 502, 'auth-failed');
    });
  });

  it('lets a waiting call sign in again within its own deadline', async () => {
    let calls = 0;
    sinon.stub(globalThis, 'fetch').callsFake((url, opts) => {
      calls += 1;
      if (calls === 1) {
        return new Promise((_, reject) => {
          opts.signal.addEventListener('abort', () => reject(opts.signal.reason));
        });
      }
      return Promise.resolve(new Response(JSON.stringify(tokenBody('t2'))));
    });
    const short = get(MANIFEST, { deadline: Date.now() + 30 });
    const long = get(MANIFEST, { deadline: Date.now() + 1000 });
    await rejects(short, 504, 'vendor-timeout');
    assert.deepEqual((await long).headers, { Authorization: 'Bearer t2' });
    assert.equal(calls, 2);
  });

  it('maps a 4xx sign-in without reading its body', async () => {
    nock(VENDOR).post('/auth/authenticate').reply(401, 'x'.repeat(65 * 1024));
    await rejects(get(), 409, 'vendor-sign-in-required');
    const stalled = new ReadableStream({ start() {} });
    sinon.stub(globalThis, 'fetch').resolves(new Response(stalled, { status: 401 }));
    await rejects(get(MANIFEST, { deadline: Date.now() + 1000 }), 409, 'vendor-sign-in-required');
  });

  it('times out a sign-in at the deadline', async () => {
    sinon.stub(globalThis, 'fetch').callsFake((url, opts) => new Promise((_, reject) => {
      opts.signal.addEventListener('abort', () => reject(opts.signal.reason));
    }));
    await rejects(get(MANIFEST, { deadline: Date.now() + 50 }), 504, 'vendor-timeout');
    await rejects(get(MANIFEST, { deadline: Date.now() - 1 }), 504, 'vendor-timeout');
  });

  it('denies token URLs outside egressHosts', async () => {
    await rejects(get(withAuth({ tokenUrl: 'https://evil.example.com/auth' })), 403, 'egress-denied');
    await rejects(get(withAuth({ tokenUrl: 'http://api.vendor.example.com/auth' })), 403, 'egress-denied');
    await rejects(get(withAuth({ tokenUrl: 'not a url' })), 501, 'auth-profile-unsupported');
  });

  it('needs tokenUrl, tokenRequest, and tokenResponse', async () => {
    await rejects(get(withAuth({ tokenUrl: undefined })), 501, 'auth-profile-unsupported');
    await rejects(get(withAuth({ tokenRequest: undefined })), 501, 'auth-profile-unsupported');
    await rejects(get(withAuth({ tokenResponse: {} })), 501, 'auth-profile-unsupported');
  });

  it('needs every credential the request uses', async () => {
    await rejects(get(MANIFEST, { values: { user: 'u' } }), 409, 'secret-missing');
  });

  it('reads JSON Pointers with escapes and without optional fields', async () => {
    const manifest = withAuth({
      tokenResponse: { accessToken: '/a~1b/c~0d' },
      tokenRequest: { body: { plain: 'x', n: null } },
    });
    nock(VENDOR).post('/auth/authenticate', { plain: 'x', n: null })
      .times(2).reply(200, { 'a/b': { 'c~d': 'tok' } });
    assert.deepEqual((await get(manifest)).headers, { Authorization: 'Bearer tok' });
    assert.deepEqual((await get(manifest)).headers, { Authorization: 'Bearer tok' });
    nock(VENDOR).post('/auth/authenticate').reply(200, '"tok"');
    await rejects(get(withAuth({ tokenResponse: { accessToken: 'no-slash' } })), 502, 'auth-failed');
  });
});
