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
import { withImageAuth } from '../../src/lib/image-auth.js';
import { env } from '../utils.js';

const html = (init = {}) => new Response('<p>x</p>', { headers: { 'Content-Type': 'text/html' }, ...init });

describe('withImageAuth', () => {
  it('sets the content host on successful HTML', () => {
    assert.equal(withImageAuth(html(), env()).headers.get('x-html2md-img-src'), 'content.da.live');
  });

  it('follows the configured origin', () => {
    const out = withImageAuth(html(), env({ CONTENT_ORIGIN: 'https://stage-content.da.live' }));
    assert.equal(out.headers.get('x-html2md-img-src'), 'stage-content.da.live');
  });

  it('replaces a wider upstream value', () => {
    const out = withImageAuth(html({ headers: { 'Content-Type': 'text/html', 'x-html2md-img-src': '*' } }), env());
    assert.equal(out.headers.get('x-html2md-img-src'), 'content.da.live');
  });

  it('leaves non-HTML and failed responses untouched', () => {
    const json = new Response('{}', { headers: { 'Content-Type': 'application/json' } });
    assert.equal(withImageAuth(json, env()), json);
    const failed = html({ status: 401 });
    assert.equal(withImageAuth(failed, env()), failed);
  });
});
