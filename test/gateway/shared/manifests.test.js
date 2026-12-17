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
import { readdirSync, readFileSync } from 'node:fs';
import { getManifest } from '../../../src/gateway/shared/manifests.js';
import { MANIFESTS } from '../../../src/gateway/manifests/index.js';
import config from '../../../cloudflare.config.ts';
import { env } from '../../utils.js';

const INTEGRITY = 'sha384-YkSnem/1c66adKoI2Wmbsa/JIslfmt9PvWc3+HfeG+fZU1dRPKmRnHTJUa0arNHx';
const CONNECTORS = { sample: { version: '1.0.0', integrity: INTEGRITY } };
const DIR = new URL('../../../src/gateway/manifests/', import.meta.url);

describe('gateway manifests', () => {
  it('returns null for a connector not in the allow list', async () => {
    assert.equal(await getManifest(env({ CONNECTORS }), 'other'), null);
    assert.equal(await getManifest(env({ CONNECTORS }), 'toString'), null);
    assert.equal(await getManifest(env(), 'sample'), null);
  });

  it('returns the bundled manifest of the allow-listed version', async () => {
    const manifest = await getManifest(env({ CONNECTORS }), 'sample');
    assert.equal(manifest.id, 'sample');
    assert.equal(manifest.version, '1.0.0');
    assert.equal(manifest.integrity, INTEGRITY);
    assert.deepEqual(manifest, JSON.parse(readFileSync(new URL('sample@1.0.0.json', DIR), 'utf8')));
  });

  it('returns a copy that cannot change the bundled manifest', async () => {
    const manifest = await getManifest(env({ CONNECTORS }), 'sample');
    manifest.egressHosts.push('evil.example.com');
    assert.ok(!(await getManifest(env({ CONNECTORS }), 'sample')).egressHosts.includes('evil.example.com'));
  });

  it('rejects an allow-listed version that is not bundled', async () => {
    const connectors = { sample: { version: '9.9.9', integrity: INTEGRITY } };
    await assert.rejects(getManifest(env({ CONNECTORS: connectors }), 'sample'), { status: 502, code: 'backend-error' });
  });

  it('rejects a bundled manifest whose integrity does not match the allow list', async () => {
    const connectors = { sample: { version: '1.0.0', integrity: 'sha384-other' } };
    await assert.rejects(getManifest(env({ CONNECTORS: connectors }), 'sample'), { status: 502, code: 'backend-error' });
  });

  it('has a source sidecar for every bundled manifest', () => {
    const files = readdirSync(DIR).filter((f) => f.endsWith('.json') && !f.endsWith('.source.json'));
    assert.ok(files.length > 0);
    assert.deepEqual(Object.keys(MANIFESTS).sort(), files.map((f) => f.replace(/\.json$/, '')).sort());
    for (const file of files) {
      const name = file.replace(/\.json$/, '');
      const manifest = JSON.parse(readFileSync(new URL(file, DIR), 'utf8'));
      assert.equal(`${manifest.id}@${manifest.version}`, name);
      const source = JSON.parse(readFileSync(new URL(`${name}.source.json`, DIR), 'utf8'));
      assert.ok(source.repository);
      assert.match(source.commit, /^[0-9a-f]{40}$/);
      assert.ok(source.path);
    }
  });

  for (const isPreview of [true, false]) {
    it(`bundles every CONNECTORS entry of the ${isPreview ? 'preview' : 'production'} config`, async () => {
      const { worker } = await config({ isPreview });
      const connectors = worker.env.CONNECTORS.value;
      for (const [id, { version, integrity }] of Object.entries(connectors)) {
        assert.equal(MANIFESTS[`${id}@${version}`]?.integrity, integrity);
      }
    });
  }
});
