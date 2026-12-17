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
import nock from 'nock';
import { getManifest } from '../../../src/gateway/shared/manifests.js';
import { MANIFESTS } from '../../../src/gateway/manifests/index.js';
import config from '../../../cloudflare.config.ts';
import { env, setup, teardown } from '../../utils.js';

const INTEGRITY = 'sha384-YkSnem/1c66adKoI2Wmbsa/JIslfmt9PvWc3+HfeG+fZU1dRPKmRnHTJUa0arNHx';
const CONNECTORS = { sample: { version: '1.0.0', integrity: INTEGRITY } };
const DIR = new URL('../../../src/gateway/manifests/', import.meta.url);

describe('gateway manifests', () => {
  beforeEach(setup);
  afterEach(teardown);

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

  describe('url entries', () => {
    const LOCAL = { smartling: { version: '2.0.0', url: 'http://localhost:3000/' } };
    const LOCAL_MANIFEST = { id: 'smartling', version: '2.0.0', integrity: 'sha384-any' };
    const allowed = (connectors = LOCAL) => env({ CONNECTORS: connectors, ALLOW_CONNECTOR_URLS: 'true' });
    const local = () => nock('http://localhost:3000').get('/connector.json');

    it('loads connector.json from the url without an integrity check', async () => {
      local().reply(200, LOCAL_MANIFEST);
      assert.deepEqual(await getManifest(allowed(), 'smartling'), LOCAL_MANIFEST);
    });

    it('loads the manifest again on every call', async () => {
      local().reply(200, LOCAL_MANIFEST);
      local().reply(200, { ...LOCAL_MANIFEST, egressHosts: ['api.example.com'] });
      await getManifest(allowed(), 'smartling');
      assert.deepEqual((await getManifest(allowed(), 'smartling')).egressHosts, ['api.example.com']);
    });

    it('rejects a url entry when ALLOW_CONNECTOR_URLS is off', async () => {
      await assert.rejects(getManifest(env({ CONNECTORS: LOCAL }), 'smartling'), { status: 502, code: 'backend-error' });
      await assert.rejects(
        getManifest(env({ CONNECTORS: LOCAL, ALLOW_CONNECTOR_URLS: 'yes' }), 'smartling'),
        { status: 502, code: 'backend-error' },
      );
    });

    it('rejects a url that is not a loopback folder', async () => {
      const urls = [
        'https://cdn.example.com/', 'http://localhost:3000/dist', 'file:///tmp/', 'not a url', 42,
        'http://localhost', 'http://127.0.0.1', 'http://evil.com@localhost', ' http://localhost/\t', 'http://localhost:3000/ ', 'not a url/',
      ];
      ['http://localhostconnector.json', 'http://127.0.0.1connector.json', 'http://localhost:3000', 'http://localhost']
        .forEach((origin) => nock(origin).persist().get(/.*/).reply(200, LOCAL_MANIFEST));
      await Promise.all(urls.map((url) => assert.rejects(
        getManifest(allowed({ smartling: { version: '2.0.0', url } }), 'smartling'),
        { status: 502, code: 'backend-error' },
      )));
    });

    it('accepts 127.0.0.1 and [::1]', async () => {
      nock('http://127.0.0.1:3000').get('/dist/connector.json').reply(200, LOCAL_MANIFEST);
      nock('http://[::1]:3000').get('/connector.json').reply(200, LOCAL_MANIFEST);
      const at = (url) => allowed({ smartling: { version: '2.0.0', url } });
      assert.deepEqual(await getManifest(at('http://127.0.0.1:3000/dist/'), 'smartling'), LOCAL_MANIFEST);
      assert.deepEqual(await getManifest(at('http://[::1]:3000/'), 'smartling'), LOCAL_MANIFEST);
    });

    it('fails with backend-error when the local server has no connector.json', async () => {
      local().reply(404);
      await assert.rejects(getManifest(allowed(), 'smartling'), { status: 502, code: 'backend-error' });
    });

    it('fails with backend-error when the local server is down', async () => {
      local().replyWithError('ECONNREFUSED');
      await assert.rejects(getManifest(allowed(), 'smartling'), { status: 502, code: 'backend-error' });
    });
  });
});
