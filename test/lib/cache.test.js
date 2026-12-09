import assert from 'node:assert/strict';
import {
  cacheResponse, isCacheable, matchCached, withDefaultCacheControl,
} from '../../src/lib/cache.js';
import {
  env, execCtx, installCache, request, restoreGlobals,
} from '../helpers.js';

describe('cache', () => {
  afterEach(restoreGlobals);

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
    it('stores a clone and returns the original', async () => {
      const stored = installCache();
      const ctx = execCtx();
      const res = new Response('body');
      const out = cacheResponse({ request: request('/o/s/p'), env: env(), execCtx: ctx }, res);
      await Promise.all(ctx.pending);
      assert.equal(out, res);
      assert.equal(stored.length, 1);
      assert.equal(await stored[0].text(), 'body');
      assert.equal(await out.text(), 'body');
    });

    it('does not store uncacheable responses', async () => {
      const stored = installCache();
      const ctx = execCtx();
      cacheResponse({ request: request('/o/s/p'), env: env(), execCtx: ctx }, new Response('x', { status: 500 }));
      assert.equal(ctx.pending.length, 0);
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
