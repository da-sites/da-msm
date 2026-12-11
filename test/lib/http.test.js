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
import {
  copyHeaders, fetchJson, isHtml, isJson, withHeaders,
} from '../../src/lib/http.js';
import { request, setup, teardown } from '../utils.js';

describe('http helpers', () => {
  beforeEach(setup);
  afterEach(teardown);

  it('copyHeaders copies every header', () => {
    const req = request('/x', { headers: { a: '1', authorization: 'Bearer t' } });
    const copy = copyHeaders(req);
    assert.equal(copy.get('a'), '1');
    assert.equal(copy.get('authorization'), 'Bearer t');
    assert.notEqual(copy, req.headers);
  });

  it('withHeaders keeps status and body', async () => {
    const res = withHeaders(new Response('hi', { status: 201, headers: { a: '1' } }), (h) => h.set('b', '2'));
    assert.equal(res.status, 201);
    assert.equal(res.headers.get('a'), '1');
    assert.equal(res.headers.get('b'), '2');
    assert.equal(await res.text(), 'hi');
  });

  it('isHtml ignores parameters and case', () => {
    assert.ok(isHtml(new Response('', { headers: { 'Content-Type': 'Text/HTML; charset=utf-8' } })));
    assert.ok(!isHtml(new Response('', { headers: { 'Content-Type': 'application/json' } })));
    assert.ok(!isHtml(new Response('')));
  });

  it('isJson ignores parameters and case', () => {
    assert.ok(isJson(new Response('', { headers: { 'Content-Type': 'Application/JSON; charset=utf-8' } })));
    assert.ok(!isJson(new Response('', { headers: { 'Content-Type': 'text/html' } })));
    assert.ok(!isJson(new Response('')));
  });

  it('fetchJson returns parsed json, or null on failure', async () => {
    nock('https://x.example')
      .get('/ok').reply(200, { a: 1 })
      .get('/bad')
      .reply(200, 'not json')
      .get('/err')
      .reply(500);
    assert.deepEqual(await fetchJson('https://x.example/ok'), { a: 1 });
    assert.equal(await fetchJson('https://x.example/bad'), null);
    assert.equal(await fetchJson('https://x.example/err'), null);
  });
});
