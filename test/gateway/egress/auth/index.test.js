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
import { authHeaders } from '../../../../src/gateway/egress/auth/index.js';

describe('gateway auth profiles', () => {
  it('applies api-key-header', () => {
    const auth = { profile: 'api-key-header', header: 'x-api-key', credentials: [{ name: 'apiKey' }] };
    assert.deepEqual(authHeaders(auth, { apiKey: 'k' }), { 'x-api-key': 'k' });
    assert.throws(() => authHeaders(auth, {}), { status: 409, code: 'secret-missing' });
  });

  it('rejects profiles that are not built', () => {
    for (const auth of [{ profile: 'basic' }, { profile: 'toString' }, {}, undefined]) {
      assert.throws(() => authHeaders(auth, {}), { status: 501, code: 'auth-profile-unsupported' });
    }
  });
});
