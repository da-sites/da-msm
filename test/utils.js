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
import nock from 'nock';
import { clearHelixCache } from '../src/gateway/shared/backend.js';
import { MANIFESTS } from '../src/gateway/manifests/index.js';
import { clearTokenCache } from '../src/gateway/egress/auth/token-cache.js';
import { clearConfigCache } from '../src/inheritance/config.js';
import { createContext } from '../src/support/context.js';

export const ADMIN_ORIGIN = 'https://admin.da.live';
export const CONTENT_ORIGIN = 'https://content.da.live';
export const AEM_ADMIN_ORIGIN = 'https://admin.hlx.page';
export const AEM_API_ORIGIN = 'https://api.aem.live';

const bundled = new Map();

const originalCaches = Object.getOwnPropertyDescriptor(globalThis, 'caches');

export function env(overrides = {}) {
  return {
    ADMIN_ORIGIN, CONTENT_ORIGIN, AEM_ADMIN_ORIGIN, AEM_API_ORIGIN, ...overrides,
  };
}

/**
 * Installs a fake `caches.default` and returns what was stored.
 */
export function installCache({ cached } = {}) {
  const stored = [];
  Object.defineProperty(globalThis, 'caches', {
    configurable: true,
    value: {
      default: {
        async match() {
          return cached?.clone();
        },
        async put(key, response) {
          stored.push(response);
        },
      },
    },
  });
  return stored;
}

export function setup() {
  nock.disableNetConnect();
  clearConfigCache();
  clearHelixCache();
  clearTokenCache();
}

/**
 * Registers a test manifest in the bundled registry; restored or removed again by `teardown()`.
 */
export function bundleManifest(id, manifest) {
  const key = `${id}@${manifest.version}`;
  if (!bundled.has(key)) {
    bundled.set(key, MANIFESTS[key]);
  }
  MANIFESTS[key] = manifest;
  return manifest;
}

export function teardown() {
  bundled.forEach((original, key) => {
    if (original === undefined) {
      delete MANIFESTS[key];
    } else {
      MANIFESTS[key] = original;
    }
  });
  bundled.clear();
  nock.cleanAll();
  nock.enableNetConnect();
  clearConfigCache();
  clearHelixCache();
  clearTokenCache();
  if (originalCaches) {
    Object.defineProperty(globalThis, 'caches', originalCaches);
  } else {
    delete globalThis.caches;
  }
}

export function request(path, init = {}) {
  return new Request(`https://worker.example${path}`, {
    headers: { Authorization: 'Bearer test-token' },
    ...init,
  });
}

export function execCtx() {
  const pending = [];
  return { pending, waitUntil: (promise) => pending.push(promise) };
}

/**
 * Creates a context for a request, with a recording execution context.
 */
export function createTestContext(vars) {
  const ctx = execCtx();
  const context = createContext(env(vars), ctx);
  return { context, pending: ctx.pending };
}

/**
 * Mocks the MSM config of an org on the admin API.
 */
export function mockMsmConfig(org, rows, status = 200) {
  const scope = nock(ADMIN_ORIGIN).get(`/config/${org}/`);
  return status === 200
    ? scope.reply(200, { msm: { data: rows } })
    : scope.reply(status);
}

/**
 * Mocks a site's DA config with `msm-locales` rows on the admin API.
 */
export function mockLocales(org, site, rows, status = 200) {
  const scope = nock(ADMIN_ORIGIN).get(`/config/${org}/${site}/`);
  return status === 200
    ? scope.reply(200, { 'msm-locales': { data: rows } })
    : scope.reply(status);
}

export function content(options = {}) {
  return nock(CONTENT_ORIGIN, options);
}

export function fakeKv(entries = {}) {
  const store = new Map(Object.entries(entries).map(([k, v]) => [k, JSON.stringify(v)]));
  const puts = [];
  return {
    store,
    puts,
    async get(key, type) {
      const value = store.get(key);
      if (value === undefined) {
        return null;
      }
      return type === 'json' ? JSON.parse(value) : value;
    },
    async put(key, value, opts) {
      puts.push({ key, opts });
      store.set(key, value);
    },
    async delete(key) {
      store.delete(key);
    },
  };
}
