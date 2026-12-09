import { withHeaders } from './http.js';
import { getSettings } from './settings.js';

export function isCacheable(request, response) {
  if (request.method !== 'GET') return false;
  if (!response.ok) return false;
  if (response.headers.has('Set-Cookie')) return false;
  const cc = response.headers.get('Cache-Control') || '';
  if (cc.includes('no-store') || cc.includes('private')) return false;
  return true;
}

export function withDefaultCacheControl(response, ttl) {
  return withHeaders(response, (headers) => {
    if (!headers.has('Cache-Control')) {
      headers.set('Cache-Control', `public, max-age=${ttl}`);
    }
  });
}

export function cacheResponse({ request, env, execCtx }, response) {
  if (!isCacheable(request, response)) return response;
  const cacheable = withDefaultCacheControl(response.clone(), getSettings(env).resolvedCacheTtl);
  execCtx.waitUntil(caches.default.put(request, cacheable));
  return response;
}

export async function matchCached(request) {
  if (request.method !== 'GET') return undefined;
  return caches.default.match(request);
}
