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
import { getManifest } from '../../../src/gateway/shared/manifests.js';
import { env, setup, teardown } from '../../utils.js';

const CONNECTORS = { sample: { version: '1.0.0', integrity: 'sha384-abc' } };
const MANIFEST = {
  id: 'sample', version: '1.0.0', integrity: 'sha384-abc', auth: { credentials: [{ name: 'apiKey' }] },
};

function jsdelivr() {
  return nock('https://cdn.jsdelivr.net')
    .get('/npm/@adobe/aem-translation-connector-sample@1.0.0/dist/connector.json');
}

describe('gateway manifests', () => {
  beforeEach(setup);
  afterEach(teardown);

  it('returns null for a connector not in the allow list', async () => {
    assert.equal(await getManifest(env({ CONNECTORS }), 'other'), null);
    assert.equal(await getManifest(env({ CONNECTORS }), 'toString'), null);
    assert.equal(await getManifest(env(), 'sample'), null);
  });

  it('fetches the allow-listed version once', async () => {
    jsdelivr().once().reply(200, MANIFEST);
    assert.deepEqual(await getManifest(env({ CONNECTORS }), 'sample'), MANIFEST);
    assert.deepEqual(await getManifest(env({ CONNECTORS }), 'sample'), MANIFEST);
  });

  it('rejects a manifest whose integrity does not match', async () => {
    jsdelivr().reply(200, { ...MANIFEST, integrity: 'sha384-other' });
    await assert.rejects(getManifest(env({ CONNECTORS }), 'sample'), { status: 502, code: 'backend-error' });
  });

  it('fails with backend-error and retries on the next call', async () => {
    jsdelivr().reply(404);
    await assert.rejects(getManifest(env({ CONNECTORS }), 'sample'), { status: 502, code: 'backend-error' });
    jsdelivr().replyWithError('boom');
    await assert.rejects(getManifest(env({ CONNECTORS }), 'sample'), { status: 502, code: 'backend-error' });
    jsdelivr().reply(200, MANIFEST);
    assert.deepEqual(await getManifest(env({ CONNECTORS }), 'sample'), MANIFEST);
  });
});
