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
import sinon from 'sinon';
import worker, { main } from '../src/index.js';
import { createContext } from '../src/support/context.js';
import {
  content, env, execCtx, installCache, mockLocales, mockMsmConfig, request, setup, teardown,
} from './utils.js';

describe('worker', () => {
  beforeEach(setup);
  afterEach(() => {
    sinon.restore();
    teardown();
  });

  it('routes /{org}/{site}/{path} to the content handler', async () => {
    installCache();
    mockLocales('idx', 'sat', []);
    mockMsmConfig('idx', [{ base: 'base', satellite: 'sat' }]);
    content()
      .get('/idx/sat/page').reply(404)
      .get('/idx/base/page')
      .reply(200, 'base content', { 'Content-Type': 'text/html' });
    const exec = execCtx();
    const res = await worker.fetch(request('/idx/sat/page'), env(), exec);
    await Promise.all(exec.pending);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), 'base content');
    assert.equal(res.headers.get('x-html2md-img-src'), 'content.da.live');
  });

  it('routes /{org}/{site} to the site root', async () => {
    installCache();
    mockLocales('idy', 'sat', []);
    mockMsmConfig('idy', []);
    content().get('/idy/sat/').reply(200, 'root');
    const res = await worker.fetch(request('/idy/sat'), env(), execCtx());
    assert.equal(await res.text(), 'root');
  });

  it('ignores repeated slashes in the path', async () => {
    installCache();
    mockLocales('idw', 'sat', []);
    mockMsmConfig('idw', []);
    content().get('/idw/sat/dir/page').reply(200, 'ok');
    const res = await worker.fetch(request('/idw//sat/dir//page'), env(), execCtx());
    assert.equal(await res.text(), 'ok');
  });

  it('forwards the query string', async () => {
    installCache();
    mockLocales('idv', 'sat', []);
    mockMsmConfig('idv', []);
    content().get('/idv/sat/page?a=1&b=2').reply(200, 'ok');
    const res = await worker.fetch(request('/idv/sat/page?a=1&b=2'), env(), execCtx());
    assert.equal(await res.text(), 'ok');
  });

  it('routes /localize/{org}/{site}/{path} to the overlay handler', async () => {
    mockLocales('idl', 'sat', []);
    const res = await worker.fetch(request('/localize/idl/sat/page'), env(), execCtx());
    assert.equal(res.status, 404);
  });

  it('returns 404 for paths that match no route', async () => {
    const responses = await Promise.all(
      ['/', '/org', '/org/'].map((path) => worker.fetch(request(path), env(), execCtx())),
    );
    assert.deepEqual(responses.map((r) => r.status), [404, 404, 404]);
  });

  it('turns unhandled errors into a 500', async () => {
    installCache();
    mockLocales('idz', 'sat', []);
    mockMsmConfig('idz', []);
    content().get('/idz/sat/page').replyWithError('boom');
    const log = { error: sinon.spy(), warn: sinon.spy() };
    const req = request('/idz/sat/page');
    const res = await main(req, { ...createContext(env(), execCtx()), log });
    assert.equal(res.status, 500);
    assert.ok(log.error.calledOnce);
  });
});
