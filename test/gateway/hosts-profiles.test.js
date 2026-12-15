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
import { isAllowedUrl } from '../../src/gateway/hosts.js';
import { authHeaders } from '../../src/gateway/profiles.js';

describe('gateway hosts', () => {
  const hosts = ['api.example.com', '*.vendor.io'];
  const allowed = (url) => isAllowedUrl(new URL(url), hosts);

  it('allows https on listed hosts and subdomains of wildcards', () => {
    assert.equal(allowed('https://api.example.com/v1'), true);
    assert.equal(allowed('https://API.example.com/v1'), true);
    assert.equal(allowed('https://eu.vendor.io/x'), true);
    assert.equal(allowed('https://a.b.vendor.io/x'), true);
  });

  it('denies other hosts, schemes, ports, credentials, and IP literals', () => {
    assert.equal(allowed('https://vendor.io/x'), false);
    assert.equal(allowed('https://evilvendor.io/x'), false);
    assert.equal(allowed('https://api.example.com.evil.com/'), false);
    assert.equal(allowed('http://api.example.com/'), false);
    assert.equal(allowed('https://api.example.com:8443/'), false);
    assert.equal(allowed('https://u:p@api.example.com/'), false);
    assert.equal(isAllowedUrl(new URL('https://127.0.0.1/'), ['127.0.0.1']), false);
    assert.equal(isAllowedUrl(new URL('https://0x7f.1/'), ['127.0.0.1']), false);
    assert.equal(isAllowedUrl(new URL('https://[::1]/'), ['[::1]']), false);
    assert.equal(isAllowedUrl(new URL('https://api.example.com/'), undefined), false);
    assert.equal(allowed('https://api.example.com./'), false);
  });

  it('denies single-label and reserved names even when listed', () => {
    const listed = (url) => isAllowedUrl(new URL(url), [new URL(url).hostname]);
    for (const url of [
      'https://localhost/', 'https://vendor/', 'https://a.localhost/', 'https://printer.local/',
      'https://db.internal/', 'https://x.corp/', 'https://x.home.arpa/', 'https://1.0.0.10.in-addr.arpa/',
      'https://x.onion/', 'https://x.test/', 'https://x.invalid/', 'https://x.example/', 'https://x.lan/',
    ]) {
      assert.equal(listed(url), false, url);
    }
    assert.equal(listed('https://api.sample.example.com/'), true);
  });
});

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
