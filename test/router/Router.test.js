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
  const name = (segs) => segs.filter((s) => s !== '*' && !s.startsWith(':')).join('-');

  it('matches literal routes and names them', () => {
    const router = new Router(name).add('/egress', a).add('/sites/list', b);
    assert.equal(router.match('/egress').handler, a);
    assert.equal(router.match('/egress').variables.route, 'egress');
    assert.equal(router.match('/sites/list').variables.route, 'sites-list');
    assert.equal(router.match('/other'), null);
    assert.equal(router.match('/egress/more'), null);
  });

  it('extracts variables', () => {
    const router = new Router(name).add('/credentials/:id', a);
    assert.deepEqual(router.match('/credentials/abc').variables, { id: 'abc', route: 'credentials' });
    assert.equal(router.match('/credentials'), null);
  });

  it('extracts a trailing wildcard as path', () => {
    const router = new Router(name).add('/:org/:site/*', a);
    assert.deepEqual(router.match('/o/s/a/b/c').variables, {
      org: 'o', site: 's', path: '/a/b/c', route: '',
    });
    assert.equal(router.match('/o/s/dir/').variables.path, '/dir/');
    assert.equal(router.match('/o/s'), null);
  });

  it('prefers literal routes over variables and wildcards', () => {
    const router = new Router(name).add('/egress', a).add('/:org/:site/*', b);
    assert.equal(router.match('/egress').handler, a);
    assert.equal(router.match('/o/s/p').handler, b);
  });

  it('falls back to a variable route when a literal prefix has no handler', () => {
    const router = new Router(name).add('/egress', a).add('/:org/:site/*', b);
    const match = router.match('/egress/site/page');
    assert.equal(match.handler, b);
    assert.equal(match.variables.org, 'egress');
  });

  it('extracts query parameters declared on the route', () => {
    const router = new Router(name).add('/profile?org,site', a);
    assert.deepEqual(
      router.match('/profile', { org: 'o', other: 'x' }).variables,
      { org: 'o', route: 'profile' },
    );
    assert.deepEqual(router.match('/profile', undefined).variables, { route: 'profile' });
    assert.deepEqual(router.match('/profile', { org: '' }).variables, { route: 'profile' });
  });
});
