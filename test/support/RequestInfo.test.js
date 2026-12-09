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
import { RequestInfo } from '../../src/support/RequestInfo.js';
import { StatusCodeError } from '../../src/support/StatusCodeError.js';
import { createContext } from '../../src/support/context.js';
import { env, request } from '../utils.js';

describe('RequestInfo', () => {
  it('exposes route variables and request details', () => {
    const req = request('/o/s/p?a=1&b=2', { method: 'PUT' });
    const info = RequestInfo.create(req, {
      org: 'o', site: 's', path: '/p', route: 'content',
    });
    assert.equal(info.request, req);
    assert.equal(info.method, 'PUT');
    assert.equal(info.org, 'o');
    assert.equal(info.site, 's');
    assert.equal(info.path, '/p');
    assert.equal(info.route, 'content');
    assert.equal(info.queryString, '?a=1&b=2');
  });

  it('defaults path to / and has an empty query string', () => {
    const info = RequestInfo.create(request('/o/s'));
    assert.equal(info.path, '/');
    assert.equal(info.queryString, '');
  });
});

describe('StatusCodeError', () => {
  it('carries the status and error code', () => {
    const e = new StatusCodeError('nope', 403, 'forbidden');
    assert.equal(e.message, 'nope');
    assert.equal(e.statusCode, 403);
    assert.equal(e.errorCode, 'forbidden');
  });
});

describe('createContext', () => {
  it('provides env, settings, query data and a logger', () => {
    const vars = env({ MAX_INHERITANCE_DEPTH: '2' });
    const exec = { waitUntil() {} };
    const context = createContext(request('/o/s/p?x=1'), vars, exec);
    assert.equal(context.env, vars);
    assert.equal(context.execCtx, exec);
    assert.equal(context.settings.maxInheritanceDepth, 2);
    assert.deepEqual(context.data, { x: '1' });
    assert.equal(context.log, console);
    assert.deepEqual(context.attributes, {});
  });
});
