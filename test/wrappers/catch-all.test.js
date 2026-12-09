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
import { StatusCodeError } from '../../src/support/StatusCodeError.js';
import catchAll from '../../src/wrappers/catch-all.js';
import { request } from '../utils.js';

describe('catchAll', () => {
  const log = { error: sinon.spy(), warn: sinon.spy() };
  afterEach(() => {
    log.error.resetHistory();
    log.warn.resetHistory();
  });

  it('passes responses through', async () => {
    const res = await catchAll(async () => new Response('ok'))(request('/x'), { log });
    assert.equal(await res.text(), 'ok');
  });

  it('turns unexpected errors into a logged 500', async () => {
    const res = await catchAll(async () => {
      throw new Error('boom');
    })(request('/x'), { log });
    assert.equal(res.status, 500);
    assert.equal(await res.text(), 'Internal Server Error');
    assert.ok(log.error.calledOnce);
  });

  it('turns status code errors into their status', async () => {
    const res = await catchAll(async () => {
      throw new StatusCodeError('denied', 403);
    })(request('/x'), { log });
    assert.equal(res.status, 403);
    assert.equal(await res.text(), 'denied');
    assert.ok(log.warn.calledOnce);
    assert.ok(log.error.notCalled);
  });
});
