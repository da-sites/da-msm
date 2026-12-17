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
import {
  ADMIN_ORIGIN, AEM_ADMIN_ORIGIN, bundleManifest, env, execCtx, fakeKv, setup, teardown,
} from '../../utils.js';

const PATH = '/.da/loc/config/translation.json';
const CONNECTORS = {
  sample: { version: '1.0.0', integrity: 'sha384-YkSnem/1c66adKoI2Wmbsa/JIslfmt9PvWc3+HfeG+fZU1dRPKmRnHTJUa0arNHx' },
  password: { version: '1.0.0', integrity: 'sha384-password' },
};
const PASSWORD_MANIFEST = {
  version: '1.0.0',
  integrity: 'sha384-password',
  egressHosts: ['*.transperfect.com'],
  auth: {
    profile: 'oauth-password',
    tokenUrl: 'https://{{host}}/oauth/token',
    credentials: [
      { name: 'clientId', required: true },
      { name: 'clientSecret', required: true },
      { name: 'username', required: true },
      { name: 'password', required: true },
      { name: 'host', required: true },
    ],
  },
};
const TOKEN = 'ims-token';

function writable(actions = 'read,write', status = 200) {
  nock(AEM_ADMIN_ORIGIN).get('/ping/o/s').reply(200);
  nock(ADMIN_ORIGIN)
    .head(`/source/o/s${PATH}`)
    .reply(status, '', { 'x-da-actions': `/o/s${PATH}=${actions}` });
}

function call(path, init, kv) {
  const req = new Request(`https://worker.example${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${TOKEN}`, ...init.headers },
  });
  return worker.fetch(req, env({ CONNECTORS, CREDENTIALS: kv }), execCtx());
}

function post(body, kv, headers = {}) {
  return call('/gateway/credentials', {
    method: 'POST',
    headers,
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }, kv);
}

const BODY = {
  org: 'o', target: { site: 's' }, connector: 'sample', field: 'apiKey', value: 'secret',
};

const RECORD = {
  org: 'o', site: 's', connector: 'sample', field: 'apiKey', value: 'old',
};

async function assertError(res, status, error) {
  assert.equal(res.status, status);
  assert.equal((await res.json()).error, error);
}

describe('POST /gateway/credentials', () => {
  beforeEach(setup);
  afterEach(teardown);

  it('stores the value and returns a new id', async () => {
    writable();
    const kv = fakeKv();
    const res = await post(BODY, kv);
    assert.equal(res.status, 201);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');
    const { id } = await res.json();
    assert.match(id, /^cred_[A-Za-z0-9_-]{22}$/);
    const record = JSON.parse(kv.store.get(`cred:${id}`));
    assert.deepEqual({ ...record, createdAt: undefined }, {
      org: 'o',
      site: 's',
      connector: 'sample',
      field: 'apiKey',
      value: 'secret',
      createdAt: undefined,
    });
    assert.ok(Date.parse(record.createdAt));
    assert.equal(kv.puts[0].opts, undefined);
  });

  it('issues a new id for an identical value', async () => {
    writable();
    writable();
    const kv = fakeKv();
    const a = await (await post(BODY, kv)).json();
    const b = await (await post(BODY, kv)).json();
    assert.notEqual(a.id, b.id);
    assert.equal(kv.store.size, 2);
  });

  it('expires the replaced record after one hour', async () => {
    writable();
    const kv = fakeKv({ 'cred:cred_old': RECORD });
    const res = await post({ ...BODY, replaces: 'cred_old' }, kv);
    assert.equal(res.status, 201);
    const put = kv.puts.find((p) => p.key === 'cred:cred_old');
    assert.deepEqual(put.opts, { expirationTtl: 3600 });
    const old = JSON.parse(kv.store.get('cred:cred_old'));
    assert.equal(old.value, 'old');
    const ttl = Date.parse(old.expiresAt) - Date.now();
    assert.ok(ttl > 3590 * 1000 && ttl <= 3600 * 1000);
  });

  it('does not extend a record that already expires', async () => {
    writable();
    const expiresAt = new Date(Date.now() + 1000).toISOString();
    const kv = fakeKv({ 'cred:cred_old': { ...RECORD, expiresAt } });
    const res = await post({ ...BODY, replaces: 'cred_old' }, kv);
    assert.equal(res.status, 201);
    assert.equal(kv.puts.length, 1);
    assert.equal(JSON.parse(kv.store.get('cred:cred_old')).expiresAt, expiresAt);
  });

  it('rejects replacing a record of another scope or an unknown id', async () => {
    const cases = [
      ['cred_x', RECORD],
      ['cred_old', { ...RECORD, org: 'p' }],
      ['cred_old', { ...RECORD, site: 't' }],
      ['cred_old', { ...RECORD, connector: 'other' }],
      ['cred_old', { ...RECORD, field: 'other' }],
    ].map(([key, value]) => fakeKv({ [`cred:${key}`]: value }));
    cases.forEach(() => writable());
    const responses = await Promise.all(cases.map((kv) => post({ ...BODY, replaces: 'cred_old' }, kv)));
    await Promise.all(responses.map((res) => assertError(res, 400, 'invalid-request')));
    assert.deepEqual(cases.map((kv) => kv.puts.length), [0, 0, 0, 0, 0]);
  });

  it('rejects a body over the size limit without trusting content-length', async () => {
    const kv = fakeKv();
    const chunk = new Uint8Array(32 * 1024).fill(32);
    let pulled = 0;
    const body = new ReadableStream({
      pull(controller) {
        pulled += 1;
        controller.enqueue(chunk);
      },
    });
    const res = await call('/gateway/credentials', { method: 'POST', body, duplex: 'half' }, kv);
    await assertError(res, 413, 'payload-too-large');
    assert.ok(pulled <= 4);
    assert.equal(kv.puts.length, 0);
  });

  it('rejects a body that streams past the size limit', async () => {
    const kv = fakeKv();
    const big = JSON.stringify({ ...BODY, value: 'a'.repeat(65 * 1024) });
    await assertError(await post(big, kv), 413, 'payload-too-large');
    assert.equal(kv.puts.length, 0);
  });

  it('rejects a replaces that is not a credential id', async () => {
    const kv = fakeKv();
    const replaces = ['cred_a/b', 'cred_a b', 'a', 'cred_', `cred_${'a'.repeat(124)}`];
    const responses = await Promise.all(replaces.map((id) => post({ ...BODY, replaces: id }, kv)));
    await Promise.all(responses.map((res) => assertError(res, 400, 'invalid-request')));
    assert.equal(kv.puts.length, 0);
  });

  it('rejects a value that is not a valid header value', async () => {
    const kv = fakeKv();
    const values = ['a\nb', 'a\rb', 'a\0b'];
    values.forEach(() => writable());
    const responses = await Promise.all(values.map((value) => post({ ...BODY, value }, kv)));
    const texts = await Promise.all(responses.map((res) => res.text()));
    responses.forEach((res) => assert.equal(res.status, 400));
    texts.forEach((text, i) => {
      assert.equal(JSON.parse(text).error, 'invalid-request');
      assert.ok(!text.includes(values[i]));
    });
    assert.equal(kv.puts.length, 0);
  });

  it('stores a valid host name for an oauth-password connector', async () => {
    bundleManifest('password', PASSWORD_MANIFEST);
    writable();
    writable();
    const kv = fakeKv();
    const body = { ...BODY, connector: 'password', field: 'host' };
    assert.equal((await post({ ...body, value: 'GL2.transperfect.com' }, kv)).status, 201);
    assert.equal((await post({ ...body, field: 'password', value: 'https://x/' }, kv)).status, 201);
    assert.equal(kv.puts.length, 2);
  });

  it('rejects a host that is not a host name for an oauth-password connector', async () => {
    bundleManifest('password', PASSWORD_MANIFEST);
    const kv = fakeKv();
    const values = [
      'https://gl2.transperfect.com', 'gl2.transperfect.com:443', 'gl2.transperfect.com/x',
      'u@gl2.transperfect.com', 'gl2.transperfect.com.', 'gl2', '10.0.0.1', 'xn--a.transperfect.com', ' gl2.transperfect.com',
    ];
    values.forEach(() => writable());
    const body = { ...BODY, connector: 'password', field: 'host' };
    const responses = await Promise.all(values.map((value) => post({ ...body, value }, kv)));
    const texts = await Promise.all(responses.map((res) => res.text()));
    responses.forEach((res) => assert.equal(res.status, 400));
    texts.forEach((text, i) => {
      assert.equal(JSON.parse(text).error, 'invalid-request');
      assert.ok(!text.includes(values[i].trim()));
    });
    assert.equal(kv.puts.length, 0);
  });

  it('rejects an oversized value, replaces, or an empty body', async () => {
    const kv = fakeKv();
    const gets = [];
    const get = kv.get.bind(kv);
    kv.get = (...args) => {
      gets.push(args);
      return get(...args);
    };
    await assertError(await post({ ...BODY, value: 'a'.repeat(8 * 1024 + 1) }, kv), 400, 'invalid-request');
    await assertError(await post({ ...BODY, value: 'é'.repeat(4 * 1024 + 1) }, kv), 400, 'invalid-request');
    await assertError(await post({ ...BODY, replaces: 'r'.repeat(129) }, kv), 400, 'invalid-request');
    await assertError(await call('/gateway/credentials', { method: 'POST' }, kv), 400, 'invalid-request');
    await assertError(await call('/gateway/credentials', { method: 'POST', body: new Uint8Array([0xff]) }, kv), 400, 'invalid-request');
    assert.equal(gets.length, 0);
    assert.equal(kv.puts.length, 0);
  });

  it('requires a token', async () => {
    const req = new Request('https://worker.example/gateway/credentials', { method: 'POST', body: '{}' });
    const res = await worker.fetch(req, env({ CONNECTORS, CREDENTIALS: fakeKv() }), execCtx());
    await assertError(res, 401, 'unauthenticated');
  });

  it('rejects a token the backend rejects', async () => {
    nock(AEM_ADMIN_ORIGIN).get('/ping/o/s').reply(200);
    nock(ADMIN_ORIGIN).head(`/source/o/s${PATH}`).reply(401);
    await assertError(await post(BODY, fakeKv()), 401, 'unauthenticated');
  });

  it('rejects a malformed body', async () => {
    const kv = fakeKv();
    await assertError(await post('not json', kv), 400, 'invalid-request');
    await assertError(await post('null', kv), 400, 'invalid-request');
    const bodies = [
      { ...BODY, org: undefined },
      { ...BODY, org: '../x' },
      { ...BODY, target: undefined },
      { ...BODY, connector: '' },
      { ...BODY, field: 1 },
      { ...BODY, value: '' },
      { ...BODY, value: 1 },
      { ...BODY, replaces: 1 },
    ];
    const responses = await Promise.all(bodies.map((body) => post(body, kv)));
    await Promise.all(responses.map((res) => assertError(res, 400, 'invalid-request')));
  });

  it('requires write on the translation config', async () => {
    writable('read');
    await assertError(await post(BODY, fakeKv()), 403, 'forbidden-config');
  });

  it('rejects a connector that is not allowed', async () => {
    writable();
    await assertError(await post({ ...BODY, connector: 'other' }, fakeKv()), 400, 'invalid-request');
  });

  it('rejects a field the manifest does not declare', async () => {
    writable();
    await assertError(await post({ ...BODY, field: 'token' }, fakeKv()), 400, 'invalid-request');
  });

  it('turns unexpected errors into a 500 in the gateway error shape', async () => {
    writable();
    const kv = fakeKv();
    kv.put = async () => {
      throw new Error('kv down');
    };
    const res = await post(BODY, kv);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');
    assert.deepEqual(await res.json(), { error: 'internal-error', message: 'internal error' });
    assert.equal(res.status, 500);
  });

  it('allows only POST', async () => {
    const res = await call('/gateway/credentials', { method: 'GET' }, fakeKv());
    await assertError(res, 405, 'method-not-allowed');
  });
});

describe('DELETE /gateway/credentials/{id}', () => {
  beforeEach(setup);
  afterEach(teardown);

  const del = (id, query, kv) => call(`/gateway/credentials/${id}${query}`, { method: 'DELETE' }, kv);

  it('deletes the record', async () => {
    writable();
    const kv = fakeKv({ 'cred:cred_a': RECORD });
    const res = await del('cred_a', '?org=o&site=s', kv);
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');
    assert.equal(kv.store.size, 0);
  });

  it('requires org and site', async () => {
    await assertError(await del('cred_a', '?org=o', fakeKv()), 400, 'invalid-request');
  });

  it('rejects an id that is not a credential id', async () => {
    const kv = fakeKv();
    await assertError(await del(`cred_${'c'.repeat(124)}`, '?org=o&site=s', kv), 400, 'invalid-request');
    await assertError(await del('cred_a%2Fb', '?org=o&site=s', kv), 400, 'invalid-request');
    await assertError(await del('cred_a%20b', '?org=o&site=s', kv), 400, 'invalid-request');
    await assertError(await del('abc', '?org=o&site=s', kv), 400, 'invalid-request');
  });

  it('requires write on the translation config', async () => {
    writable('read');
    const kv = fakeKv({ 'cred:cred_a': RECORD });
    await assertError(await del('cred_a', '?org=o&site=s', kv), 403, 'forbidden-config');
    assert.equal(kv.store.size, 1);
  });

  it('returns 404 for an unknown id or a record of another site', async () => {
    writable();
    writable();
    const kv = fakeKv({ 'cred:cred_a': { ...RECORD, site: 't' } });
    await assertError(await del('cred_x', '?org=o&site=s', kv), 404, 'credential-not-found');
    await assertError(await del('cred_a', '?org=o&site=s', kv), 404, 'credential-not-found');
    assert.equal(kv.store.size, 1);
  });

  it('allows only DELETE', async () => {
    await assertError(await call('/gateway/credentials/cred_a', { method: 'POST' }, fakeKv()), 405, 'method-not-allowed');
  });
});
