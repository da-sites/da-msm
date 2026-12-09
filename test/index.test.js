import assert from 'node:assert/strict';
import sinon from 'sinon';
import worker from '../src/index.js';
import {
  env, execCtx, installCache, msmConfig, request, restoreGlobals, stubFetch,
} from './helpers.js';

describe('worker', () => {
  afterEach(restoreGlobals);

  it('inherits from a base site through the router', async () => {
    installCache();
    stubFetch((url) => {
      if (url === 'https://admin.da.live/config/idx/') return msmConfig([{ base: 'base', satellite: 'sat' }]);
      if (url.endsWith('/idx/sat/page')) return new Response('', { status: 404 });
      return new Response('base content', { headers: { 'Content-Type': 'text/html' } });
    });
    const ctx = execCtx();
    const res = await worker.fetch(request('/idx/sat/page'), env(), ctx);
    await Promise.all(ctx.pending);
    assert.equal(res.status, 200);
    assert.equal(await res.text(), 'base content');
    assert.equal(res.headers.get('x-html2md-img-src'), 'content.da.live');
  });

  it('returns 404 for paths that match no route', async () => {
    const fetchStub = stubFetch(() => assert.fail('no fetch expected'));
    const responses = await Promise.all(
      ['/', '/org', '/org/'].map((path) => worker.fetch(request(path), env(), execCtx())),
    );
    assert.deepEqual(responses.map((r) => r.status), [404, 404, 404]);
    assert.equal(fetchStub.length, 0);
  });

  it('turns unhandled errors into a 500', async () => {
    installCache();
    sinon.stub(console, 'error');
    stubFetch(() => {
      throw new Error('boom');
    });
    const res = await worker.fetch(request('/orgx/sat/page'), env(), execCtx());
    assert.equal(res.status, 500);
    assert.equal(await res.text(), 'Internal Server Error');
    assert.ok(console.error.calledOnce);
  });
});
