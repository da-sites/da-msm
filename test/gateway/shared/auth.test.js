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
import { bearerToken, userId } from '../../../src/gateway/shared/auth.js';

function jwt(payload) {
  const encode = (o) => btoa(JSON.stringify(o)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${encode({ alg: 'none' })}.${encode(payload)}.sig`;
}

describe('gateway auth', () => {
  it('reads the bearer token', () => {
    const req = new Request('https://x', { headers: { Authorization: 'Bearer abc' } });
    assert.equal(bearerToken(req), 'abc');
  });

  it('rejects a missing or malformed token with 401 unauthenticated', () => {
    for (const headers of [{}, { Authorization: 'Basic abc' }, { Authorization: 'Bearer ' }]) {
      assert.throws(
        () => bearerToken(new Request('https://x', { headers })),
        { status: 401, code: 'unauthenticated' },
      );
    }
  });

  it('reads user_id from the token payload', () => {
    assert.equal(userId(jwt({ user_id: 'u1@AdobeID' })), 'u1@AdobeID');
    assert.equal(userId(jwt({ sub: 'x' })), null);
    assert.equal(userId('not-a-jwt'), null);
  });
});
