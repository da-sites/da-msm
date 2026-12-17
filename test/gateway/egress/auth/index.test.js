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
import { authorize } from '../../../../src/gateway/egress/auth/index.js';

describe('gateway auth profiles', () => {
  it('applies api-key-header', async () => {
    const manifest = { auth: { profile: 'api-key-header', header: 'x-api-key', credentials: [{ name: 'apiKey' }] } };
    assert.deepEqual(await authorize(manifest, { apiKey: 'k' }), { headers: { 'x-api-key': 'k' }, renew: null });
    await assert.rejects(authorize(manifest, {}), { status: 409, code: 'secret-missing' });
  });

  it('applies basic with a UTF-8 user and password', async () => {
    const manifest = { auth: { profile: 'basic', credentials: [{ name: 'user' }, { name: 'password' }] } };
    const auth = await authorize(manifest, { user: 'ü', password: 'p:w' });
    assert.deepEqual(auth, { headers: { Authorization: 'Basic w7w6cDp3' }, renew: null });
  });

  it('rejects basic without both credentials or with a colon in the user', async () => {
    const manifest = { auth: { profile: 'basic', credentials: [{ name: 'user' }, { name: 'password' }] } };
    const missing = [{ user: 'u' }, { password: 'p' }, { user: '', password: 'p' }, { user: 'u', password: 7 }];
    await Promise.all(missing.map((values) => assert.rejects(
      authorize(manifest, values),
      { status: 409, code: 'secret-missing' },
    )));
    await assert.rejects(authorize({ auth: { profile: 'basic' } }, {}), { status: 409, code: 'secret-missing' });
    await assert.rejects(
      authorize(manifest, { user: 'u:x', password: 'p' }),
      { status: 409, code: 'secret-invalid', message: 'credential user is not valid' },
    );
  });

  it('rejects profiles that are not built', async () => {
    const cases = [{ profile: 'bearer-static' }, { profile: 'toString' }, {}, undefined];
    await Promise.all(cases.map((auth) => assert.rejects(
      authorize({ auth }, {}),
      { status: 501, code: 'auth-profile-unsupported' },
    )));
  });
});
