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
import {
  cacheResponse, isCacheable, matchCached, withDefaultCacheControl,
} from '../../src/lib/cache.js';
import { RequestInfo } from '../../src/support/RequestInfo.js';
import {
  createTestContext, installCache, request, teardown,
} from '../utils.js';

describe('cache', () => {
  afterEach(teardown);

  describe('isCacheable', () => {
    const get = request('/o/s/p');
    it('accepts ok GET responses', () => {
      assert.ok(isCacheable(get, new Response('x')));
    });

    it('rejects non-GET, errors, cookies and private/no-store', () => {
      assert.ok(!isCacheable(request('/o/s/p', { method: 'POST' }), new Response('x')));
      assert.ok(!isCacheable(get, new Response('x', { status: 404 })));
      assert.ok(!isCacheable(get, new Response('x', { headers: { 'Set-Cookie': 'a=b' } })));
      assert.ok(!isCacheable(get, new Response('x', { headers: { 'Cache-Control': 'no-store' } })));
      assert.ok(!isCacheable(get, new Response('x', { headers: { 'Cache-Control': 'private' } })));
    });
  });

  describe('withDefaultCacheControl', () => {
    it('adds a default only when absent', () => {
      assert.equal(withDefaultCacheControl(new Response('x'), 300).headers.get('Cache-Control'), 'public, max-age=300');
      const kept = withDefaultCacheControl(new Response('x', { headers: { 'Cache-Control': 'max-age=1' } }), 300);
      assert.equal(kept.headers.get('Cache-Control'), 'max-age=1');
    });
  });

  describe('cacheResponse', () => {
    it('stores a clone with the configured ttl and returns the original', async () => {
      const stored = installCache();
      const req = request('/o/s/p');
      const { context, pending } = createTestContext(req, { RESOLVED_CACHE_TTL_SECONDS: '42' });
      const res = new Response('body');
      const out = cacheResponse(context, RequestInfo.create(req), res);
      await Promise.all(pending);
      assert.equal(out, res);
      assert.equal(stored.length, 1);
      assert.equal(stored[0].headers.get('Cache-Control'), 'public, max-age=42');
      assert.equal(await stored[0].text(), 'body');
      assert.equal(await out.text(), 'body');
    });

    it('does not store uncacheable responses', () => {
      const stored = installCache();
      const req = request('/o/s/p');
      const { context, pending } = createTestContext(req);
      cacheResponse(context, RequestInfo.create(req), new Response('x', { status: 500 }));
      assert.equal(pending.length, 0);
      assert.equal(stored.length, 0);
    });
  });

  describe('matchCached', () => {
    it('only looks up GET requests', async () => {
      installCache({ cached: new Response('hit') });
      assert.equal(await (await matchCached(request('/o/s/p'))).text(), 'hit');
      assert.equal(await matchCached(request('/o/s/p', { method: 'POST' })), undefined);
    });
  });
});
