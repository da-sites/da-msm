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
import { main } from '../../../src/index.js';
import { createContext } from '../../../src/support/context.js';
import {
  ADMIN_ORIGIN, AEM_ADMIN_ORIGIN, bundleManifest, env, execCtx, fakeKv, setup, teardown,
} from '../../utils.js';

const VENDOR = 'https://api.sample.example.com';
const CONNECTORS = { sample: { version: '1.0.0', integrity: 'sha384-abc' } };
const MANIFEST = {
  version: '1.0.0',
  integrity: 'sha384-abc',
  egressHosts: ['api.sample.example.com', '*.cdn.sample.example.com'],
  egressHeaders: ['X-Vendor-Trace', 'x-forwarded-for', 7],
  auth: {
    profile: 'api-key-header',
    header: 'x-api-key',
    credentials: [{ name: 'apiKey', required: true }, { name: 'extra' }],
  },
};
const RECORD = {
  org: 'o', site: 's', connector: 'sample', field: 'apiKey', value: 'secret-key',
};

function sheet(tables) {
  return Object.fromEntries(Object.entries(tables).map(([k, data]) => [k, { data }]));
}

const LOCATIONS = sheet({
  locations: [
    { path: '/', source: '' },
    { path: '/fr', source: '/' },
    { path: '/de/', source: 'base:/' },
    { path: '', source: 'base:/x' },
  ],
});
const TRANSLATION = sheet({
  connectors: [{ id: 'sample' }],
  credentials: [{ connector: 'sample', field: 'apiKey', id: 'cred_a' }],
});

function ping(...sites) {
  sites.forEach((site) => nock(AEM_ADMIN_ORIGIN).get(`/ping/o/${site}`).reply(200));
}

function writable(path, actions = 'read,write') {
  nock(ADMIN_ORIGIN).head(`/source/o/s${path}`)
    .reply(200, '', { 'x-da-actions': `/o/s${path}=${actions}` });
}

function source(site, path, status, body) {
  nock(ADMIN_ORIGIN).get(`/source/o/${site}/.da/loc/config/${path}`).reply(status, body);
}

function manifest(body = MANIFEST) {
  bundleManifest('sample', body);
}

function allChecks({ translation = TRANSLATION, paths = ['/fr'] } = {}) {
  ping('s');
  paths.forEach((p) => writable(p));
  source('s', 'locations.json', 200, LOCATIONS);
  source('s', 'translation.json', 200, translation);
  manifest();
}

const BODY = {
  connector: { id: 'sample', version: '0.9.0' },
  scope: { org: 'o', site: 's', locations: ['/fr'] },
  request: {
    url: `${VENDOR}/v1/jobs`,
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-vendor-trace': '1' },
    body: '{"a":1}',
  },
};

let log;

async function egress(body, { kv = fakeKv({ 'cred:cred_a': RECORD }), headers } = {}) {
  const req = new Request('https://worker.example/gateway/egress', {
    method: 'POST',
    headers: headers ?? { Authorization: 'Bearer tok' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const context = createContext(env({ CONNECTORS, CREDENTIALS: kv }), execCtx());
  const res = await main(req, { ...context, log });
  return { status: res.status, body: await res.json(), headers: res.headers };
}

function withRequest(request) {
  return { ...BODY, request: { ...BODY.request, ...request } };
}

describe('POST /gateway/egress', () => {
  beforeEach(() => {
    setup();
    log = { info: sinon.spy(), error: sinon.spy(), warn: sinon.spy() };
  });
  afterEach(() => {
    sinon.restore();
    teardown();
  });

  it('forwards the request with credentials and returns the vendor response', async () => {
    allChecks();
    nock(VENDOR, { badheaders: ['authorization', 'cookie'] })
      .matchHeader('content-type', 'application/json')
      .matchHeader('x-api-key', 'secret-key')
      .matchHeader('x-vendor-trace', '1')
      .post('/v1/jobs', { a: 1 })
      .reply(201, { id: 'job1' }, { 'Content-Type': 'application/json', 'Set-Cookie': 'x=y', 'X-Req': 'r' });
    const res = await egress(BODY);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
    assert.equal(res.body.status, 201);
    assert.equal(res.body.body, '{"id":"job1"}');
    assert.equal(res.body.bodyEncoding, undefined);
    assert.equal(res.body.headers['x-req'], 'r');
    assert.equal(res.body.headers['set-cookie'], undefined);
  });

  describe('audit record', () => {
    function audit() {
      assert.equal(log.info.callCount, 1);
      return JSON.parse(log.info.firstCall.args[0]);
    }

    it('logs one record for a successful call without sensitive data', async () => {
      allChecks();
      nock(VENDOR).post('/v1/jobs').query({ apiKey: 'secret' })
        .reply(201, { id: 'job-body-text' }, { 'Content-Type': 'application/json' });
      await egress(withRequest({ url: `${VENDOR}/v1/jobs?apiKey=secret` }));
      const record = audit();
      assert.equal(record.event, 'egress');
      assert.equal(record.method, 'POST');
      assert.equal(record.status, 200);
      assert.equal(record.error, undefined);
      assert.equal(typeof record.durationMs, 'number');
      assert.equal(record.org, 'o');
      assert.equal(record.site, 's');
      assert.equal(record.configSite, 's');
      assert.equal(record.connector, 'sample');
      assert.equal(record.version, '1.0.0');
      assert.equal(record.vendorMethod, 'POST');
      assert.equal(record.vendorHost, 'api.sample.example.com');
      assert.equal(record.vendorStatus, 201);
      assert.equal(record.authProfile, 'api-key-header');
      const line = log.info.firstCall.args[0];
      ['secret', 'tok', 'stolen', '/v1/jobs', 'job-body-text', '"a":1'].forEach((text) => {
        assert.ok(!line.includes(text), text);
      });
    });

    it('logs the matched wildcard entry instead of the caller-chosen host', async () => {
      allChecks();
      nock('https://alice-example.cdn.sample.example.com').post('/v1/jobs').reply(200, 'ok');
      await egress(withRequest({ url: 'https://alice-example.cdn.sample.example.com/v1/jobs' }));
      const record = audit();
      assert.equal(record.vendorHost, '*.cdn.sample.example.com');
      assert.ok(!log.info.firstCall.args[0].includes('alice-example'));
    });

    it('logs a denied call with what is known so far', async () => {
      allChecks();
      await egress(withRequest({ url: 'https://evil.example.com/x?y=1' }));
      const record = audit();
      assert.equal(record.status, 403);
      assert.equal(record.error, 'egress-denied');
      assert.equal(record.org, 'o');
      assert.equal(record.site, 's');
      assert.equal(record.connector, 'sample');
      assert.equal(record.vendorHost, undefined);
      assert.equal(record.vendorStatus, undefined);
    });

    it('does not log a caller version or an unchecked host', async () => {
      allChecks();
      await egress({
        ...withRequest({ url: 'https://192.0.2.10/x' }),
        connector: { id: 'sample', version: '1.0.0-MARKER' },
      });
      const line = log.info.firstCall.args[0];
      assert.equal(audit().error, 'egress-denied');
      assert.ok(!line.includes('MARKER'));
      assert.ok(!line.includes('192.0.2.10'));
    });

    it('logs no version or host when a check fails before the host check', async () => {
      ping('s');
      nock(ADMIN_ORIGIN).head('/source/o/s/fr')
        .reply(403, '', { 'x-da-actions': '/o/s/fr=read' });
      await egress(withRequest({ url: 'https://192.0.2.10/x' }));
      const record = audit();
      assert.equal(record.error, 'forbidden-target');
      assert.equal(record.version, undefined);
      assert.equal(record.vendorHost, undefined);
    });

    it('logs a request that fails before parsing without org or site', async () => {
      await egress('{nope');
      const record = audit();
      assert.equal(record.status, 400);
      assert.equal(record.error, 'invalid-request');
      assert.equal(record.org, undefined);
      assert.equal(record.site, undefined);
    });

    it('logs the pointed-at config site', async () => {
      ping('s', 'base');
      writable('/fr');
      source('s', 'locations.json', 200, LOCATIONS);
      source('s', 'translation.json', 200, sheet({ use: [{ site: 'base' }] }));
      source('base', 'translation.json', 200, TRANSLATION);
      manifest();
      nock(VENDOR).post('/v1/jobs').reply(200, 'ok');
      await egress(BODY, { kv: fakeKv({ 'cred:cred_a': { ...RECORD, site: 'base' } }) });
      const record = audit();
      assert.equal(record.site, 's');
      assert.equal(record.configSite, 'base');
    });
  });

  it('sends and returns binary bodies as base64', async () => {
    allChecks();
    nock(VENDOR).put('/v1/file', (b) => b === '\u0001\u0002')
      .reply(200, Buffer.from([0, 255]), { 'Content-Type': 'application/octet-stream' });
    const res = await egress(withRequest({
      url: `${VENDOR}/v1/file`, method: 'PUT', body: btoa('\u0001\u0002'), bodyEncoding: 'base64',
    }));
    assert.equal(res.body.body, btoa('\u0000\u00ff'));
    assert.equal(res.body.bodyEncoding, 'base64');
  });

  it('returns an empty body without an encoding', async () => {
    allChecks();
    nock(VENDOR).get('/v1/jobs').reply(204);
    const res = await egress(withRequest({ method: 'GET', body: undefined, headers: undefined }));
    assert.deepEqual(res.body, { status: 204, headers: {}, body: '' });
  });

  it('uses a pointed-at config and its credential scope', async () => {
    ping('s', 'base');
    writable('/fr');
    source('s', 'locations.json', 200, LOCATIONS);
    source('s', 'translation.json', 200, sheet({ use: [{ site: 'base' }] }));
    source('base', 'translation.json', 200, TRANSLATION);
    manifest();
    nock(VENDOR).matchHeader('x-api-key', 'secret-key').post('/v1/jobs').reply(200, 'ok');
    const kv = fakeKv({ 'cred:cred_a': { ...RECORD, site: 'base' } });
    const res = await egress(BODY, { kv });
    assert.equal(res.body.status, 200);
  });

  describe('token-exchange', () => {
    const TOKEN_MANIFEST = {
      ...MANIFEST,
      auth: {
        profile: 'token-exchange',
        tokenUrl: `${VENDOR}/auth`,
        credentials: [{ name: 'apiKey', required: true }],
        tokenRequest: { body: { key: '{{apiKey}}' } },
        tokenResponse: { accessToken: '/token', expiresIn: '/expires' },
      },
    };

    function tokenChecks() {
      ping('s');
      writable('/fr');
      source('s', 'locations.json', 200, LOCATIONS);
      source('s', 'translation.json', 200, TRANSLATION);
      manifest(TOKEN_MANIFEST);
    }

    function token(value) {
      nock(VENDOR).post('/auth', { key: 'secret-key' }).reply(200, { token: value, expires: 3600 });
    }

    it('signs in, retries once with a new token when the vendor rejects a cached one', async () => {
      tokenChecks();
      token('t1');
      nock(VENDOR, { badheaders: ['x-api-key'] }).matchHeader('authorization', 'Bearer t1')
        .post('/v1/jobs').reply(200, 'first', { 'content-type': 'text/plain' });
      assert.equal((await egress(BODY)).body.body, 'first');

      tokenChecks();
      nock(VENDOR).matchHeader('authorization', 'Bearer t1').post('/v1/jobs').reply(401);
      token('t2');
      nock(VENDOR).matchHeader('authorization', 'Bearer t2').post('/v1/jobs', { a: 1 }).reply(200, 'second', { 'content-type': 'text/plain' });
      assert.equal((await egress(BODY)).body.body, 'second');
    });

    it('retries without reading an oversized or stalled 401 body', async () => {
      tokenChecks();
      token('t1');
      nock(VENDOR).post('/v1/jobs').reply(200, 'first', { 'content-type': 'text/plain' });
      await egress(BODY);

      tokenChecks();
      nock(VENDOR).matchHeader('authorization', 'Bearer t1').post('/v1/jobs')
        .reply(401, 'x', { 'Content-Length': String(11 * 1024 * 1024) });
      token('t2');
      nock(VENDOR).matchHeader('authorization', 'Bearer t2').post('/v1/jobs')
        .reply(200, 'second', { 'content-type': 'text/plain' });
      assert.equal((await egress(BODY)).body.body, 'second');

      tokenChecks();
      const realFetch = globalThis.fetch;
      sinon.stub(globalThis, 'fetch').callsFake((url, opts) => {
        if (String(url) === `${VENDOR}/v1/jobs` && opts.headers.get('authorization') === 'Bearer t2') {
          return Promise.resolve(new Response(new ReadableStream({ start() {} }), { status: 401 }));
        }
        return realFetch(url, opts);
      });
      token('t3');
      nock(VENDOR).matchHeader('authorization', 'Bearer t3').post('/v1/jobs')
        .reply(200, 'third', { 'content-type': 'text/plain' });
      assert.equal((await egress({ ...BODY, deadlineMs: 2000 })).body.body, 'third');
    });

    it('returns a 401 for a new token without retrying', async () => {
      tokenChecks();
      token('t1');
      nock(VENDOR).post('/v1/jobs').reply(401, 'no');
      const res = await egress(BODY);
      assert.equal(res.status, 200);
      assert.equal(res.body.status, 401);
      assert.ok(nock.isDone());
    });

    function siteChecks(site, translation, base) {
      ping(site, ...(base ? [base] : []));
      nock(ADMIN_ORIGIN).head(`/source/o/${site}/fr`)
        .reply(200, '', { 'x-da-actions': `/o/${site}/fr=read,write` });
      source(site, 'locations.json', 200, LOCATIONS);
      source(site, 'translation.json', 200, translation);
      if (base) {
        source(base, 'translation.json', 200, TRANSLATION);
      }
      manifest(TOKEN_MANIFEST);
    }

    function credentials(id) {
      return sheet({
        connectors: [{ id: 'sample' }],
        credentials: [{ connector: 'sample', field: 'apiKey', id }],
      });
    }

    function forSite(site) {
      return { ...BODY, scope: { ...BODY.scope, site } };
    }

    function tokenFor(apiKey, value) {
      nock(VENDOR).post('/auth', { key: apiKey }).reply(200, { token: value, expires: 3600 });
    }

    function vendor(value) {
      nock(VENDOR).matchHeader('authorization', `Bearer ${value}`).post('/v1/jobs')
        .reply(200, value, { 'content-type': 'text/plain' });
    }

    function vendorPending() {
      return nock.pendingMocks().filter((mock) => mock.includes(VENDOR));
    }

    async function call(site, kv) {
      return (await egress(forSite(site), { kv })).body.body;
    }

    it('signs in separately for two config sites of the same connector', async () => {
      const kv = fakeKv({
        'cred:cred_a': { ...RECORD, site: 's' },
        'cred:cred_b': { ...RECORD, site: 's2', value: 'other-key' },
      });
      siteChecks('s', credentials('cred_a'));
      tokenFor('secret-key', 't1');
      vendor('t1');
      assert.equal(await call('s', kv), 't1');

      siteChecks('s2', credentials('cred_b'));
      tokenFor('other-key', 't2');
      vendor('t2');
      assert.equal(await call('s2', kv), 't2');

      siteChecks('s', credentials('cred_a'));
      vendor('t1');
      assert.equal(await call('s', kv), 't1');
      assert.deepEqual(vendorPending(), []);
    });

    it('signs in again when the credential id changes', async () => {
      const kv = fakeKv({
        'cred:cred_a': RECORD,
        'cred:cred_b': { ...RECORD, value: 'rotated-key' },
      });
      siteChecks('s', credentials('cred_a'));
      tokenFor('secret-key', 't1');
      vendor('t1');
      assert.equal(await call('s', kv), 't1');

      siteChecks('s', credentials('cred_b'));
      tokenFor('rotated-key', 't2');
      vendor('t2');
      assert.equal(await call('s', kv), 't2');
      assert.deepEqual(vendorPending(), []);
    });

    it('shares one token between request sites that use the same config site', async () => {
      const kv = fakeKv({ 'cred:cred_a': { ...RECORD, site: 'base' } });
      const use = sheet({ use: [{ site: 'base' }] });
      siteChecks('s', use, 'base');
      tokenFor('secret-key', 't1');
      vendor('t1');
      assert.equal(await call('s', kv), 't1');

      siteChecks('s2', use, 'base');
      vendor('t1');
      assert.equal(await call('s2', kv), 't1');
      assert.deepEqual(vendorPending(), []);
    });

    it('fails with vendor-sign-in-required when the vendor rejects the credentials', async () => {
      tokenChecks();
      nock(VENDOR).post('/auth').reply(403);
      const res = await egress(BODY);
      assert.equal(res.status, 409);
      assert.equal(res.body.error, 'vendor-sign-in-required');
    });
  });

  describe('oauth-client-credentials', () => {
    const LOGIN = 'https://login.sample.example.com';
    const OAUTH_MANIFEST = {
      ...MANIFEST,
      egressHosts: [...MANIFEST.egressHosts, 'login.sample.example.com'],
      auth: {
        profile: 'oauth-client-credentials',
        tokenUrl: `${LOGIN}/oauth/token`,
        credentials: [{ name: 'clientId', required: true }, { name: 'clientSecret', required: true }],
      },
    };
    const OAUTH_TRANSLATION = sheet({
      connectors: [{ id: 'sample' }],
      credentials: [
        { connector: 'sample', field: 'clientId', id: 'cred_a' },
        { connector: 'sample', field: 'clientSecret', id: 'cred_b' },
      ],
    });
    const KV = {
      'cred:cred_a': { ...RECORD, field: 'clientId', value: 'client-1' },
      'cred:cred_b': { ...RECORD, field: 'clientSecret', value: 'client-secret' },
    };

    function oauthChecks() {
      ping('s');
      writable('/fr');
      source('s', 'locations.json', 200, LOCATIONS);
      source('s', 'translation.json', 200, OAUTH_TRANSLATION);
      manifest(OAUTH_MANIFEST);
    }

    function token(value) {
      nock(LOGIN, { badheaders: ['authorization'] })
        .matchHeader('content-type', 'application/x-www-form-urlencoded')
        .post('/oauth/token', 'grant_type=client_credentials&client_id=client-1&client_secret=client-secret')
        .reply(200, { access_token: value, token_type: 'Bearer', expires_in: 3600 });
    }

    it('signs in, retries once with a new token when the vendor rejects a cached one', async () => {
      oauthChecks();
      token('t1');
      nock(VENDOR).matchHeader('authorization', 'Bearer t1')
        .post('/v1/jobs').reply(200, 'first', { 'content-type': 'text/plain' });
      const first = await egress(BODY, { kv: fakeKv(KV) });
      assert.equal(first.body.body, 'first');
      assert.ok(!JSON.stringify(first.body).includes('client-secret'));

      oauthChecks();
      nock(VENDOR).matchHeader('authorization', 'Bearer t1').post('/v1/jobs').reply(401);
      token('t2');
      nock(VENDOR).matchHeader('authorization', 'Bearer t2').post('/v1/jobs', { a: 1 }).reply(200, 'second', { 'content-type': 'text/plain' });
      assert.equal((await egress(BODY, { kv: fakeKv(KV) })).body.body, 'second');
    });

    it('fails with vendor-sign-in-required when the vendor rejects the client', async () => {
      oauthChecks();
      nock(LOGIN).post('/oauth/token').reply(401, { error: 'invalid_client' });
      const res = await egress(BODY, { kv: fakeKv(KV) });
      assert.equal(res.status, 409);
      assert.equal(res.body.error, 'vendor-sign-in-required');
    });
  });

  describe('oauth-password', () => {
    const LOGIN = 'https://login.sample.example.com';
    const BASIC = `Basic ${Buffer.from('client-1:client-secret').toString('base64')}`;
    const FORM = 'grant_type=password&username=user-1&password=pass-1';
    const PASSWORD_MANIFEST = {
      ...MANIFEST,
      egressHosts: [...MANIFEST.egressHosts, 'login.sample.example.com'],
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
    const HOST_MANIFEST = {
      ...PASSWORD_MANIFEST,
      egressHosts: ['*.transperfect.com'],
      auth: {
        ...PASSWORD_MANIFEST.auth,
        tokenUrl: 'https://{{host}}/oauth/token',
        credentials: [...PASSWORD_MANIFEST.auth.credentials, { name: 'host', required: true }],
      },
    };
    const PASSWORD_CREDENTIALS = [
      { connector: 'sample', field: 'clientId', id: 'cred_a' },
      { connector: 'sample', field: 'clientSecret', id: 'cred_b' },
      { connector: 'sample', field: 'username', id: 'cred_c' },
      { connector: 'sample', field: 'password', id: 'cred_d' },
    ];
    const PASSWORD_TRANSLATION = sheet({
      connectors: [{ id: 'sample' }],
      credentials: PASSWORD_CREDENTIALS,
    });
    const KV = {
      'cred:cred_a': { ...RECORD, field: 'clientId', value: 'client-1' },
      'cred:cred_b': { ...RECORD, field: 'clientSecret', value: 'client-secret' },
      'cred:cred_c': { ...RECORD, field: 'username', value: 'user-1' },
      'cred:cred_d': { ...RECORD, field: 'password', value: 'pass-1' },
      'cred:cred_h': { ...RECORD, field: 'host', value: 'gl2.transperfect.com' },
      'cred:cred_i': { ...RECORD, field: 'host', value: 'gl3.transperfect.com' },
      'cred:cred_j': { ...RECORD, field: 'host', value: 'evil.example.com' },
      'cred:cred_k': { ...RECORD, field: 'host', value: 'https://gl2.transperfect.com' },
    };

    function hostTranslation(id) {
      return sheet({
        connectors: [{ id: 'sample' }],
        credentials: [
          ...PASSWORD_CREDENTIALS,
          ...(id ? [{ connector: 'sample', field: 'host', id }] : []),
        ],
      });
    }

    function passwordChecks(body = PASSWORD_MANIFEST, translation = PASSWORD_TRANSLATION) {
      ping('s');
      writable('/fr');
      source('s', 'locations.json', 200, LOCATIONS);
      source('s', 'translation.json', 200, translation);
      manifest(body);
    }

    function token(value, origin = LOGIN) {
      nock(origin)
        .matchHeader('authorization', BASIC)
        .matchHeader('content-type', 'application/x-www-form-urlencoded')
        .post('/oauth/token', FORM)
        .reply(200, {
          access_token: value, token_type: 'Bearer', expires_in: 3600, refresh_token: 'r1',
        });
    }

    it('signs in, retries once with a new token when the vendor rejects a cached one', async () => {
      passwordChecks();
      token('t1');
      nock(VENDOR).matchHeader('authorization', 'Bearer t1')
        .post('/v1/jobs').reply(200, 'first', { 'content-type': 'text/plain' });
      const first = await egress(BODY, { kv: fakeKv(KV) });
      assert.equal(first.body.body, 'first');
      ['client-secret', 'pass-1', 't1', 'r1'].forEach((value) => {
        assert.ok(!JSON.stringify(first.body).includes(value));
        assert.ok(!log.info.firstCall.args[0].includes(value));
      });

      passwordChecks();
      nock(VENDOR).matchHeader('authorization', 'Bearer t1').post('/v1/jobs').reply(401);
      token('t2');
      nock(VENDOR).matchHeader('authorization', 'Bearer t2').post('/v1/jobs', { a: 1 }).reply(200, 'second', { 'content-type': 'text/plain' });
      assert.equal((await egress(BODY, { kv: fakeKv(KV) })).body.body, 'second');
    });

    it('fails with vendor-sign-in-required when the vendor rejects the user', async () => {
      passwordChecks();
      nock(LOGIN).post('/oauth/token').reply(400, { error: 'invalid_grant' });
      const res = await egress(BODY, { kv: fakeKv(KV) });
      assert.equal(res.status, 409);
      assert.equal(res.body.error, 'vendor-sign-in-required');
    });

    it('signs in at the stored host, not at the host of the request', async () => {
      const call = async (hostId, host) => {
        passwordChecks(HOST_MANIFEST, hostTranslation(hostId));
        const url = `https://${host}/rest/v0/projects`;
        nock(`https://${host}`).matchHeader('authorization', (value) => value === `Bearer ${hostId}-token`)
          .get('/rest/v0/projects').reply(200, host, { 'content-type': 'text/plain' });
        return (await egress(withRequest({ url, method: 'GET', body: undefined }), { kv: fakeKv(KV) })).body.body;
      };
      token('cred_h-token', 'https://gl2.transperfect.com');
      assert.equal(await call('cred_h', 'gl3.transperfect.com'), 'gl3.transperfect.com');
      assert.equal(await call('cred_h', 'gl4.transperfect.com'), 'gl4.transperfect.com');
      token('cred_i-token', 'https://gl3.transperfect.com');
      assert.equal(await call('cred_i', 'gl2.transperfect.com'), 'gl2.transperfect.com');
      assert.deepEqual(nock.pendingMocks().filter((mock) => mock.includes('transperfect')), []);
    });

    [
      ['missing', undefined, 409, 'secret-missing'],
      ['not a host name', 'cred_k', 409, 'secret-invalid'],
      ['outside egressHosts', 'cred_j', 403, 'egress-denied'],
    ].forEach(([name, id, status, error]) => {
      it(`fails when the host credential is ${name}`, async () => {
        passwordChecks(HOST_MANIFEST, hostTranslation(id));
        const res = await egress(withRequest({ url: 'https://gl2.transperfect.com/x' }), { kv: fakeKv(KV) });
        assert.equal(res.status, status);
        assert.equal(res.body.error, error);
        assert.ok(!JSON.stringify(res.body).includes('https://gl2.transperfect.com'));
      });
    });

    it('rejects a token URL with a credential placeholder', async () => {
      passwordChecks({
        ...HOST_MANIFEST,
        auth: { ...HOST_MANIFEST.auth, tokenUrl: 'https://{{host}}/oauth/token?u={{username}}' },
      }, hostTranslation('cred_h'));
      const res = await egress(withRequest({ url: 'https://gl2.transperfect.com/x' }), { kv: fakeKv(KV) });
      assert.equal(res.status, 501);
      assert.equal(res.body.error, 'auth-profile-unsupported');
      assert.ok(!JSON.stringify(res.body).includes('user-1'));
    });
  });

  it('returns a redirect to the connector without following it', async () => {
    allChecks();
    nock(VENDOR).post('/v1/jobs').reply(302, '', { Location: `${VENDOR}/v1/other` });
    const res = await egress(BODY);
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 302);
    assert.equal(res.body.headers.location, `${VENDOR}/v1/other`);
  });

  it('maps vendor errors and timeouts', async () => {
    allChecks();
    nock(VENDOR).post('/v1/jobs').replyWithError('down');
    let res = await egress(BODY);
    assert.equal(res.status, 502);
    assert.equal(res.body.error, 'vendor-unreachable');

    allChecks();
    const realFetch = globalThis.fetch;
    sinon.stub(globalThis, 'fetch').callsFake((url, opts) => (String(url).startsWith(VENDOR)
      ? new Promise((_, reject) => {
        opts.signal.addEventListener('abort', () => reject(opts.signal.reason));
      })
      : realFetch(url, opts)));
    res = await egress({ ...BODY, deadlineMs: 50 });
    assert.equal(res.status, 504);
    assert.equal(res.body.error, 'vendor-timeout');
  });

  it('fails when the deadline passes during the checks', async () => {
    allChecks();
    const now = Date.now();
    // the gateway route and the egress handler each read the clock once at the start
    sinon.stub(Date, 'now').onCall(0).returns(now).onCall(1)
      .returns(now)
      .returns(now + 31000);
    const res = await egress(BODY);
    assert.equal(res.status, 504);
    assert.equal(res.body.error, 'vendor-timeout');
  });

  it('caps the vendor response at 10 MB', async () => {
    allChecks();
    nock(VENDOR).post('/v1/jobs').reply(200, 'x', { 'Content-Length': String(11 * 1024 * 1024) });
    let res = await egress(BODY);
    assert.equal(res.status, 413);
    assert.equal(res.body.error, 'payload-too-large');

    allChecks();
    nock(VENDOR).post('/v1/jobs').reply(200, 'y'.repeat(10 * 1024 * 1024 + 1), { 'Content-Type': 'text/plain' });
    res = await egress(BODY);
    assert.equal(res.status, 413);
  });

  it('does not apply the response size cap to the Content-Length of a HEAD response', async () => {
    allChecks();
    nock(VENDOR).head('/v1/jobs').reply(200, '', { 'Content-Length': String(11 * 1024 * 1024) });
    const res = await egress(withRequest({ method: 'HEAD', body: undefined }));
    assert.equal(res.status, 200);
    assert.equal(res.body.status, 200);
  });

  it('caps a binary response at 10 MB after base64 encoding', async () => {
    allChecks();
    nock(VENDOR).post('/v1/jobs').reply(200, Buffer.alloc(8 * 1024 * 1024), { 'Content-Type': 'application/octet-stream' });
    const res = await egress(BODY);
    assert.equal(res.status, 413);
  });

  it('measures a decoded text response in UTF-8 bytes', async () => {
    allChecks();
    nock(VENDOR).post('/v1/jobs').reply(200, Buffer.alloc(4 * 1024 * 1024, 0xff), { 'Content-Type': 'text/plain' });
    const res = await egress(BODY);
    assert.equal(res.status, 413);
  });

  it('measures a text request body in UTF-8 bytes', async () => {
    const res = await egress(withRequest({ body: '\u00e9'.repeat(6 * 1024 * 1024) }));
    assert.equal(res.status, 413);
    assert.equal(res.body.error, 'payload-too-large');
  });

  it('bounds the checks by the deadline', async () => {
    ping('s');
    const realFetch = globalThis.fetch;
    sinon.stub(globalThis, 'fetch').callsFake((url, opts) => (String(url).startsWith(ADMIN_ORIGIN)
      ? new Promise(() => {})
      : realFetch(url, opts)));
    const res = await egress({ ...BODY, deadlineMs: 30 });
    assert.equal(res.status, 504);
    assert.equal(res.body.error, 'vendor-timeout');
  });

  it('bounds reading the request by the maximum deadline', async () => {
    const clock = sinon.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{'));
      },
    });
    const req = new Request('https://worker.example/gateway/egress', {
      method: 'POST', headers: { Authorization: 'Bearer tok' }, body: stream, duplex: 'half',
    });
    const context = createContext(env({ CONNECTORS, CREDENTIALS: fakeKv() }), execCtx());
    const pending = main(req, { ...context, log });
    await clock.tickAsync(30000);
    const res = await pending;
    assert.equal(res.status, 504);
  });

  it('caps the request body at 10 MB', async () => {
    const res = await egress(withRequest({ body: 'x'.repeat(10 * 1024 * 1024 + 1) }));
    assert.equal(res.status, 413);
    const big = await egress('{}', { headers: { Authorization: 'Bearer tok', 'Content-Length': String(30 * 1024 * 1024) } });
    assert.equal(big.status, 413);
  });

  describe('checks', () => {
    it('requires a token', async () => {
      const res = await egress(BODY, { headers: {} });
      assert.equal(res.status, 401);
    });

    [
      ['invalid JSON', 'nope'],
      ['a null body', 'null'],
      ['no request', { ...BODY, request: undefined }],
      ['no connector', { ...BODY, connector: undefined }],
      ['no version', { ...BODY, connector: { id: 'sample' } }],
      ['no scope', { ...BODY, scope: undefined }],
      ['locations not an array', { ...BODY, scope: { ...BODY.scope, locations: '/fr' } }],
      ['too many locations', { ...BODY, scope: { ...BODY.scope, locations: Array.from({ length: 51 }, (_, i) => `/l${i}`) } }],
      ['a relative location', { ...BODY, scope: { ...BODY.scope, locations: ['fr'] } }],
      ['a location with ..', { ...BODY, scope: { ...BODY.scope, locations: ['/fr/../x'] } }],
      ['a location with %', { ...BODY, scope: { ...BODY.scope, locations: ['/fr%2f'] } }],
      ...['/fr\\..\\x', '/fr/./x', '/fr/.', '/fr?x', '/fr#x', '/fr\t/x', '//fr', '/fr//x', '', '/fr x', '/f\u00e9', 1].map((location) => [
        `the location ${JSON.stringify(location)}`,
        { ...BODY, scope: { ...BODY.scope, locations: [location] } },
      ]),
      ['a bad deadline', { ...BODY, deadlineMs: -1 }],
      ['a bad url', withRequest({ url: 'nope' })],
      ['a bad method', withRequest({ method: 'TRACE' })],
      ['array headers', withRequest({ headers: [] })],
      ['non-string header', withRequest({ headers: { a: 1 } })],
      ['null headers', withRequest({ headers: null })],
      ...['a\r\nX-Evil: 1', 'a\nb', 'a\rb', 'a\0b'].map((value) => [
        `the header value ${JSON.stringify(value)}`, withRequest({ headers: { accept: value } }),
      ]),
      ...['/.da', '/.da/', '/.da/x'].map((location) => [
        `the reserved location ${location}`,
        { ...BODY, scope: { ...BODY.scope, locations: [location] } },
      ]),
      ['non-string body', withRequest({ body: 1 })],
      ['bad encoding', withRequest({ bodyEncoding: 'hex' })],
      ['bad base64', withRequest({ body: '***', bodyEncoding: 'base64' })],
      ['a GET body', withRequest({ method: 'GET' })],
    ].forEach(([name, body]) => {
      it(`rejects ${name} with 400`, async () => {
        const res = await egress(body);
        assert.equal(res.status, 400);
        assert.equal(res.body.error, 'invalid-request');
      });
    });

    it('forwards a config-scope call with write on the translation config', async () => {
      ping('s');
      writable('/.da/loc/config/translation.json');
      source('s', 'translation.json', 200, TRANSLATION);
      manifest();
      nock(VENDOR).get('/v1/projects').matchHeader('x-api-key', 'secret-key').reply(200, '[]', { 'content-type': 'application/json' });
      const res = await egress({
        ...BODY,
        scope: { org: 'o', site: 's', locations: [] },
        request: { url: `${VENDOR}/v1/projects` },
      });
      assert.equal(res.status, 200);
      assert.equal(res.body.status, 200);
      assert.equal(res.body.body, '[]');
    });

    it('denies a config-scope call without write on the translation config', async () => {
      ping('s');
      writable('/.da/loc/config/translation.json', 'read');
      const res = await egress({ ...BODY, scope: { org: 'o', site: 's', locations: [] } });
      assert.equal(res.status, 403);
      assert.equal(res.body.error, 'forbidden-config');
    });

    function pointerSetup(baseActions) {
      const path = '/.da/loc/config/translation.json';
      ping('s', 'base');
      writable(path);
      nock(ADMIN_ORIGIN).head(`/source/o/base${path}`)
        .reply(200, '', { 'x-da-actions': `/o/base${path}=${baseActions}` });
      source('s', 'translation.json', 200, sheet({ use: [{ site: 'base' }] }));
      source('base', 'translation.json', 200, TRANSLATION);
      manifest();
    }

    it('denies a config-scope call through a pointer without write on the pointed-at config', async () => {
      pointerSetup('read');
      const vendor = nock(VENDOR).post('/v1/jobs').reply(200, 'ok');
      const kv = fakeKv({ 'cred:cred_a': { ...RECORD, site: 'base' } });
      const get = sinon.spy(kv, 'get');
      const res = await egress({ ...BODY, scope: { org: 'o', site: 's', locations: [] } }, { kv });
      assert.equal(res.status, 403);
      assert.equal(res.body.error, 'forbidden-config');
      assert.match(res.body.message, /o\/base/);
      assert.equal(vendor.isDone(), false);
      assert.equal(get.called, false);
    });

    it('forwards a config-scope call through a pointer with write on both configs', async () => {
      pointerSetup('read,write');
      nock(VENDOR).matchHeader('x-api-key', 'secret-key').post('/v1/jobs').reply(200, 'ok');
      const kv = fakeKv({ 'cred:cred_a': { ...RECORD, site: 'base' } });
      const res = await egress({ ...BODY, scope: { org: 'o', site: 's', locations: [] } }, { kv });
      assert.equal(res.status, 200);
      assert.equal(res.body.status, 200);
    });

    it('runs the connector and host checks on a config-scope call', async () => {
      ping('s');
      writable('/.da/loc/config/translation.json');
      source('s', 'translation.json', 200, TRANSLATION);
      manifest();
      const res = await egress({
        ...BODY,
        scope: { org: 'o', site: 's', locations: [] },
        request: { url: 'https://evil.example.com/' },
      });
      assert.equal(res.status, 403);
      assert.equal(res.body.error, 'egress-denied');
    });

    it('requires write on every location', async () => {
      ping('s');
      writable('/fr');
      writable('/de', 'read');
      const res = await egress({ ...BODY, scope: { ...BODY.scope, locations: ['/fr', '/de/', '/fr/'] } });
      assert.equal(res.status, 403);
      assert.equal(res.body.error, 'forbidden-target');
    });

    it('requires every location to be a target location', async () => {
      ping('s');
      writable('/fr');
      writable('/de');
      writable('/it');
      source('s', 'locations.json', 200, LOCATIONS);
      const res = await egress({ ...BODY, scope: { ...BODY.scope, locations: ['/fr', '/de', '/it'] } });
      assert.equal(res.status, 403);
      assert.equal(res.body.error, 'scope-invalid');
    });

    it('accepts a target location with an empty path as the root', async () => {
      allChecks({ paths: ['/'] });
      nock(VENDOR).post('/v1/jobs').reply(200, 'ok');
      const res = await egress({ ...BODY, scope: { ...BODY.scope, locations: ['/'] } });
      assert.equal(res.body.status, 200);
    });

    it('denies the scope without a readable locations config', async () => {
      ping('s');
      writable('/fr');
      source('s', 'locations.json', 404);
      const res = await egress(BODY);
      assert.equal(res.body.error, 'scope-invalid');
    });

    [
      ['no translation config', 404],
      ['a config without the connector', 200, sheet({ connectors: [{ id: 'other' }] })],
    ].forEach(([name, status, translation]) => {
      it(`denies the connector with ${name}`, async () => {
        ping('s');
        writable('/fr');
        source('s', 'locations.json', 200, LOCATIONS);
        source('s', 'translation.json', status, translation);
        const res = await egress(BODY);
        assert.equal(res.status, 403);
        assert.equal(res.body.error, 'connector-not-allowed');
      });
    });

    it('denies a connector that is not in the allow list', async () => {
      ping('s');
      writable('/fr');
      source('s', 'locations.json', 200, LOCATIONS);
      source('s', 'translation.json', 200, sheet({ connectors: [{ id: 'other' }] }));
      const res = await egress({ ...BODY, connector: { id: 'other', version: '1' } });
      assert.equal(res.body.error, 'connector-not-allowed');
    });

    it('denies a host outside the egress hosts', async () => {
      allChecks();
      const res = await egress(withRequest({ url: 'https://evil.example.com/' }));
      assert.equal(res.status, 403);
      assert.equal(res.body.error, 'egress-denied');
    });

    it('forwards default and manifest headers in any case', async () => {
      allChecks();
      nock(VENDOR, { badheaders: ['x-forwarded-for'] })
        .matchHeader('accept', 'text/plain')
        .matchHeader('x-vendor-trace', 't')
        .post('/v1/jobs')
        .reply(200, 'ok');
      const res = await egress(withRequest({
        headers: { Accept: 'text/plain', 'Content-Type': 'text/plain', 'X-VENDOR-Trace': 't' },
      }));
      assert.equal(res.body.status, 200);
    });

    ['authorization', 'Cookie', 'x-forwarded-for', 'cf-connecting-ip', 'user-agent', 'x-other'].forEach((name) => {
      it(`rejects the request header ${name} before reading credentials`, async () => {
        allChecks();
        const kv = fakeKv({ 'cred:cred_a': RECORD });
        const get = sinon.spy(kv, 'get');
        const vendor = nock(VENDOR).post('/v1/jobs').reply(200);
        const res = await egress(withRequest({ headers: { [name]: 'Bearer stolen' } }), { kv });
        assert.equal(res.status, 400);
        assert.equal(res.body.error, 'header-not-allowed');
        assert.equal(res.body.message, `${name} is not an allowed request header`);
        assert.equal(get.called, false);
        assert.equal(vendor.isDone(), false);
      });
    });

    it('ignores a manifest egressHeaders value that is not an array', async () => {
      ping('s');
      writable('/fr');
      source('s', 'locations.json', 200, LOCATIONS);
      source('s', 'translation.json', 200, TRANSLATION);
      manifest({ ...MANIFEST, egressHeaders: 'x-vendor-trace' });
      const res = await egress(BODY);
      assert.equal(res.status, 400);
      assert.equal(res.body.error, 'header-not-allowed');
    });

    it('ignores a wildcard that covers a public suffix', async () => {
      ping('s');
      writable('/fr');
      source('s', 'locations.json', 200, LOCATIONS);
      source('s', 'translation.json', 200, TRANSLATION);
      manifest({ ...MANIFEST, egressHosts: ['*.com'] });
      const kv = fakeKv({ 'cred:cred_a': RECORD });
      const get = sinon.spy(kv, 'get');
      const vendor = nock('https://attacker.com').post('/').reply(200);
      const res = await egress(withRequest({ url: 'https://attacker.com/' }), { kv });
      assert.equal(res.status, 403);
      assert.equal(res.body.error, 'egress-denied');
      assert.equal(get.called, false);
      assert.equal(vendor.isDone(), false);
    });

    it('rejects a missing required credential', async () => {
      allChecks({ translation: sheet({ connectors: [{ id: 'sample' }] }) });
      const res = await egress(BODY);
      assert.equal(res.status, 409);
      assert.equal(res.body.error, 'secret-missing');
    });

    it('rejects a credential value that cannot be a header value without echoing it', async () => {
      allChecks();
      const kv = fakeKv({ 'cred:cred_a': { ...RECORD, value: 'bad-value\r\nX: 1' } });
      const scope = nock(VENDOR).post('/v1/jobs').reply(200, 'ok');
      const res = await egress(BODY, { kv });
      assert.equal(res.status, 409);
      assert.equal(res.body.error, 'secret-invalid');
      assert.ok(scope.isDone() === false);
      assert.ok(!JSON.stringify(res.body).includes('bad-value'));
      assert.ok(!log.info.firstCall.args[0].includes('bad-value'));
    });

    it('rejects a configured id that is not a credential id without reading it', async () => {
      allChecks({
        translation: sheet({
          connectors: [{ id: 'sample' }],
          credentials: [{ connector: 'sample', field: 'apiKey', id: `cred_${'a'.repeat(600)}` }],
        }),
      });
      const kv = {
        get: () => {
          throw new Error('key too long');
        },
      };
      const res = await egress(BODY, { kv });
      assert.equal(res.status, 409);
      assert.equal(res.body.error, 'secret-invalid');
    });

    it('rejects a credential that is missing from the store or of another scope', async () => {
      allChecks();
      let res = await egress(BODY, { kv: fakeKv() });
      assert.equal(res.status, 409);
      assert.equal(res.body.error, 'secret-invalid');
      allChecks();
      res = await egress(BODY, { kv: fakeKv({ 'cred:cred_a': { ...RECORD, site: 'other' } }) });
      assert.equal(res.body.error, 'secret-invalid');
    });

    it('rejects a manifest without credentials for a profile that needs one', async () => {
      ping('s');
      writable('/fr');
      source('s', 'locations.json', 200, LOCATIONS);
      source('s', 'translation.json', 200, TRANSLATION);
      manifest({ ...MANIFEST, auth: { ...MANIFEST.auth, credentials: undefined } });
      const res = await egress(BODY);
      assert.equal(res.status, 409);
      assert.equal(res.body.error, 'secret-missing');
    });

    it('rejects an auth profile that is not built', async () => {
      ping('s');
      writable('/fr');
      source('s', 'locations.json', 200, LOCATIONS);
      source('s', 'translation.json', 200, TRANSLATION);
      manifest({ ...MANIFEST, auth: { profile: 'basic' } });
      const res = await egress(BODY);
      assert.equal(res.status, 501);
      assert.equal(res.body.error, 'auth-profile-unsupported');
    });
  });
});
