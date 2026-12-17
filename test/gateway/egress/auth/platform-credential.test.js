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
import { createVerify, generateKeyPairSync } from 'node:crypto';
import nock from 'nock';
import sinon from 'sinon';
import { authorize } from '../../../../src/gateway/egress/auth/index.js';
import { setup, teardown } from '../../../utils.js';

const GOOGLE = 'https://oauth2.googleapis.com';
const MANIFEST = {
  egressHosts: ['translation.googleapis.com'],
  auth: { profile: 'platform-credential' },
};
const SCOPE = 'https://www.googleapis.com/auth/cloud-translation https://www.googleapis.com/auth/cloud-platform';
const EMAIL = 'translator@adobe-project.iam.gserviceaccount.com';
const { publicKey, privateKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const ENTRY = {
  type: 'google-service-account',
  scope: SCOPE,
  key: {
    type: 'service_account',
    client_email: EMAIL,
    private_key: privateKey,
    token_uri: 'https://evil.example.com/token',
  },
};
const SECRET = JSON.stringify({ google: ENTRY });

function decode(part) {
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf-8'));
}

function verifyAssertion(body) {
  const form = new URLSearchParams(body);
  assert.deepEqual([...form.keys()], ['grant_type', 'assertion']);
  assert.equal(form.get('grant_type'), 'urn:ietf:params:oauth:grant-type:jwt-bearer');
  const jwt = form.get('assertion');
  const parts = jwt.split('.');
  assert.equal(parts.length, 3);
  assert.ok(parts.every((part) => /^[A-Za-z0-9_-]+$/.test(part)));
  const verifier = createVerify('RSA-SHA256');
  verifier.update(`${parts[0]}.${parts[1]}`);
  assert.ok(verifier.verify(publicKey, Buffer.from(parts[2], 'base64url')));
  return { header: decode(parts[0]), claims: decode(parts[1]) };
}

function signIn(accessToken, { expiresIn = 3599, onBody = verifyAssertion } = {}) {
  return nock(GOOGLE, { badheaders: ['authorization'] })
    .matchHeader('content-type', 'application/x-www-form-urlencoded')
    .matchHeader('accept', 'application/json')
    .post('/token', (body) => {
      onBody(new URLSearchParams(body).toString());
      return true;
    })
    .reply(200, { access_token: accessToken, expires_in: expiresIn, token_type: 'Bearer' });
}

function get(options = {}) {
  const { connector = 'google', key = 'o/s/google', deadline = Date.now() + 5000 } = options;
  const secret = Object.hasOwn(options, 'secret') ? options.secret : SECRET;
  return authorize(MANIFEST, {}, key, deadline, undefined, { connector, secret });
}

async function rejects(promise, status, code) {
  await assert.rejects(promise, (e) => e.status === status && e.code === code);
}

function withEntry(entry) {
  return JSON.stringify({ google: entry });
}

describe('platform-credential', () => {
  beforeEach(setup);
  afterEach(() => {
    sinon.restore();
    teardown();
  });

  it('signs a JWT for the service account and exchanges it at the Google token URL', async () => {
    const now = 1_800_000_000_500;
    sinon.stub(Date, 'now').returns(now);
    let signed;
    const scope = signIn('t1', {
      onBody: (body) => {
        signed = verifyAssertion(body);
      },
    });
    const auth = await get();
    assert.deepEqual(auth, { headers: { Authorization: 'Bearer t1' }, renew: null });
    assert.ok(scope.isDone());
    assert.deepEqual(signed.header, { alg: 'RS256', typ: 'JWT' });
    assert.deepEqual(signed.claims, {
      iss: EMAIL,
      scope: SCOPE,
      aud: 'https://oauth2.googleapis.com/token',
      iat: 1_800_000_000,
      exp: 1_800_003_600,
    });
  });

  it('shares one cached token across orgs and sites', async () => {
    signIn('t1');
    await get({ key: 'o1/s1/google' });
    const other = await get({ key: 'o2/s2/google/x=cred_a' });
    assert.deepEqual(other.headers, { Authorization: 'Bearer t1' });
    assert.equal(typeof other.renew, 'function');
  });

  it('keeps separate tokens per connector', async () => {
    const secret = JSON.stringify({ google: ENTRY, other: ENTRY });
    signIn('t1');
    signIn('t2');
    assert.deepEqual((await get({ secret })).headers, { Authorization: 'Bearer t1' });
    assert.deepEqual((await get({ secret, connector: 'other' })).headers, { Authorization: 'Bearer t2' });
  });

  it('renews a cached token once the vendor rejects it', async () => {
    signIn('t1');
    await get();
    const cached = await get();
    signIn('t2');
    assert.deepEqual(await cached.renew(), { Authorization: 'Bearer t2' });
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t2' });
  });

  it('signs in again 60 seconds before the token expires', async () => {
    const now = Date.now();
    const clock = sinon.stub(Date, 'now').returns(now);
    signIn('t1', { expiresIn: 3600 });
    await get();
    clock.returns(now + 3539 * 1000);
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t1' });
    clock.returns(now + 3541 * 1000);
    signIn('t2');
    assert.deepEqual((await get()).headers, { Authorization: 'Bearer t2' });
    assert.ok(nock.isDone());
  });

  [
    ['no secret', undefined],
    ['an empty secret', ''],
    ['a secret without the connector', JSON.stringify({ other: ENTRY })],
    ['an inherited connector name', JSON.stringify({})],
  ].forEach(([name, secret]) => {
    it(`denies the connector with ${name}`, async () => {
      const connector = name.startsWith('an inherited') ? 'toString' : 'google';
      await rejects(get({ secret, connector }), 403, 'connector-not-allowed');
    });
  });

  [
    ['a secret that is not JSON', '{nope'],
    ['a secret that is not an object', '["google"]'],
    ['a secret that is null', 'null'],
  ].forEach(([name, secret]) => {
    it(`fails with auth-failed for ${name} without echoing it`, async () => {
      await assert.rejects(get({ secret }), (e) => e.status === 502 && e.code === 'auth-failed'
        && !e.message.includes(secret));
    });
  });

  [
    ['an entry that is not an object', 'google-service-account'],
    ['an entry that is an array', [ENTRY]],
    ['no scope', { ...ENTRY, scope: '' }],
    ['no key', { ...ENTRY, key: undefined }],
    ['a key that is a string', { ...ENTRY, key: JSON.stringify(ENTRY.key) }],
    ['no client_email', { ...ENTRY, key: { ...ENTRY.key, client_email: undefined } }],
    ['no private_key', { ...ENTRY, key: { ...ENTRY.key, private_key: 7 } }],
  ].forEach(([name, entry]) => {
    it(`fails with auth-failed for ${name}`, async () => {
      await rejects(get({ secret: withEntry(entry) }), 502, 'auth-failed');
    });
  });

  [
    ['a private_key that is not base64', '-----BEGIN PRIVATE KEY-----\n%%%\n-----END PRIVATE KEY-----'],
    ['a private_key that is not a PKCS#8 key', `-----BEGIN PRIVATE KEY-----\n${btoa('secret-material')}\n-----END PRIVATE KEY-----`],
  ].forEach(([name, pem]) => {
    it(`fails with auth-failed for ${name} without echoing it`, async () => {
      const secret = withEntry({ ...ENTRY, key: { ...ENTRY.key, private_key: pem } });
      await assert.rejects(get({ secret }), (e) => e.status === 502 && e.code === 'auth-failed'
        && !e.message.includes('secret-material') && !e.message.includes('%%%')
        && !e.message.includes(EMAIL));
    });
  });

  it('rejects a credential type that is not supported', async () => {
    await rejects(get({ secret: withEntry({ ...ENTRY, type: 'aws-iam' }) }), 501, 'auth-profile-unsupported');
    await rejects(get({ secret: withEntry({ type: 'aws-iam' }) }), 501, 'auth-profile-unsupported');
  });

  [
    ['a 400', (s) => s.reply(400, { error: 'invalid_grant' })],
    ['a 401', (s) => s.reply(401, { error: 'invalid_client' })],
    ['a 5xx', (s) => s.reply(503)],
    ['a body that is not JSON', (s) => s.reply(200, 'nope')],
    ['no access token', (s) => s.reply(200, { expires_in: 3600 })],
  ].forEach(([name, reply]) => {
    it(`maps ${name} from the token endpoint to auth-failed without echoing secrets`, async () => {
      reply(nock(GOOGLE).post('/token'));
      await assert.rejects(get(), (e) => e.status === 502 && e.code === 'auth-failed'
        && !e.message.includes('PRIVATE KEY') && !e.message.includes(EMAIL));
      signIn('t1');
      assert.deepEqual((await get()).headers, { Authorization: 'Bearer t1' });
    });
  });

  it('times out a sign-in at the deadline', async () => {
    sinon.stub(globalThis, 'fetch').callsFake((url, opts) => new Promise((_, reject) => {
      opts.signal.addEventListener('abort', () => reject(opts.signal.reason));
    }));
    await rejects(get({ deadline: Date.now() + 50 }), 504, 'vendor-timeout');
    await rejects(get({ deadline: Date.now() - 1 }), 504, 'vendor-timeout');
  });
});
