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
import { Router } from '../../src/router/Router.js';

describe('Router', () => {
  const a = () => 'a';
  const b = () => 'b';

  it('matches literal routes', () => {
    const router = new Router().add('/egress', a);
    assert.equal(router.match('/egress').handler, a);
    assert.deepEqual(router.match('/egress').params, {});
    assert.equal(router.match('/egress/').handler, a);
    assert.equal(router.match('/other'), null);
    assert.equal(router.match('/egress/more'), null);
    assert.equal(router.match('/'), null);
  });

  it('extracts variables', () => {
    const router = new Router().add('/credentials/:id', a);
    assert.deepEqual(router.match('/credentials/abc').params, { id: 'abc' });
    assert.equal(router.match('/credentials'), null);
  });

  it('extracts a trailing wildcard as path', () => {
    const router = new Router().add('/:org/:site/*', a);
    assert.deepEqual(router.match('/o/s/a/b/c').params, { org: 'o', site: 's', path: '/a/b/c' });
    assert.equal(router.match('/o/s').params.path, '/');
    assert.equal(router.match('/o/s/').params.path, '/');
    assert.equal(router.match('/o'), null);
  });

  it('preserves a single trailing slash in the wildcard path', () => {
    const router = new Router().add('/:org/:site/*', a);
    assert.equal(router.match('/o/s/dir/').params.path, '/dir/');
    assert.equal(router.match('/o/s/dir').params.path, '/dir');
  });

  it('ignores empty segments', () => {
    const router = new Router().add('/:org/:site/*', a);
    assert.deepEqual(router.match('/o//s/a//b').params, { org: 'o', site: 's', path: '/a/b' });
    assert.equal(router.match('/o//'), null);
  });

  it('matches in registration order', () => {
    const router = new Router().add('/egress', a).add('/:org/:site/*', b);
    assert.equal(router.match('/egress').handler, a);
    assert.equal(router.match('/o/s/p').handler, b);
    assert.equal(router.match('/egress/s/p').handler, b);
  });
});
