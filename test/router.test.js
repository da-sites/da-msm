import assert from 'node:assert/strict';
import { Router } from '../src/router.js';

describe('Router', () => {
  const a = () => 'a';
  const b = () => 'b';

  it('matches literal routes', () => {
    const router = new Router().add('GET', '/egress', a);
    assert.equal(router.match('GET', '/egress').handler, a);
    assert.equal(router.match('GET', '/egress/').handler, a);
    assert.equal(router.match('GET', '/other'), null);
    assert.equal(router.match('GET', '/egress/more'), null);
  });

  it('filters by method, and * matches any', () => {
    const router = new Router().add('POST', '/x', a).add('*', '/y', b);
    assert.equal(router.match('GET', '/x'), null);
    assert.equal(router.match('POST', '/x').handler, a);
    assert.equal(router.match('DELETE', '/y').handler, b);
  });

  it('extracts params', () => {
    const router = new Router().add('GET', '/credentials/:id', a);
    assert.deepEqual(router.match('GET', '/credentials/abc').params, { id: 'abc' });
    assert.equal(router.match('GET', '/credentials'), null);
  });

  it('extracts a trailing wildcard, including an empty one', () => {
    const router = new Router().add('*', '/:org/:site/*path', a);
    assert.deepEqual(router.match('GET', '/o/s/a/b/c').params, { org: 'o', site: 's', path: 'a/b/c' });
    assert.deepEqual(router.match('GET', '/o/s').params, { org: 'o', site: 's', path: '' });
    assert.equal(router.match('GET', '/o'), null);
    assert.equal(router.match('GET', '/'), null);
  });

  it('uses the first matching route', () => {
    const router = new Router().add('GET', '/egress', a).add('GET', '/:org/:site/*path', b);
    assert.equal(router.match('GET', '/egress').handler, a);
    assert.equal(router.match('GET', '/o/s/p').handler, b);
  });
});
