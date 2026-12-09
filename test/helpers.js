import sinon from 'sinon';
import { clearConfigCache } from '../src/inheritance/config.js';

export const ADMIN_ORIGIN = 'https://admin.da.live';
export const CONTENT_ORIGIN = 'https://content.da.live';

const originalCaches = Object.getOwnPropertyDescriptor(globalThis, 'caches');

export function installCache({ cached } = {}) {
  const stored = [];
  Object.defineProperty(globalThis, 'caches', {
    configurable: true,
    value: {
      default: {
        async match() { return cached?.clone(); },
        async put(key, response) { stored.push(response); },
      },
    },
  });
  return stored;
}

export function restoreGlobals() {
  sinon.restore();
  clearConfigCache();
  if (originalCaches) Object.defineProperty(globalThis, 'caches', originalCaches);
  else delete globalThis.caches;
}

export function env(overrides = {}) {
  return { ADMIN_ORIGIN, CONTENT_ORIGIN, ...overrides };
}

export function execCtx() {
  const pending = [];
  return { pending, waitUntil: (promise) => pending.push(promise) };
}

export function msmConfig(rows) {
  return Response.json({ msm: { data: rows } });
}

export function stubFetch(handler) {
  const requests = [];
  sinon.stub(globalThis, 'fetch').callsFake(async (url, opts) => {
    requests.push({ url, opts });
    return handler(url, opts);
  });
  return requests;
}

export function request(path, init = {}) {
  return new Request(`https://worker.example${path}`, {
    headers: { Authorization: 'Bearer test-token' },
    ...init,
  });
}
