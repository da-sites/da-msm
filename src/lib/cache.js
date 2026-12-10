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
import { withHeaders } from './http.js';

export function isCacheable(request, response) {
  if (request.method !== 'GET') {
    return false;
  }
  if (!response.ok) {
    return false;
  }
  if (response.headers.has('Set-Cookie')) {
    return false;
  }
  const cc = response.headers.get('Cache-Control') || '';
  if (cc.includes('no-store') || cc.includes('private')) {
    return false;
  }
  return true;
}

export function withDefaultCacheControl(response, ttl) {
  return withHeaders(response, (headers) => {
    if (!headers.has('Cache-Control')) {
      headers.set('Cache-Control', `public, max-age=${ttl}`);
    }
  });
}

export async function matchCached(request) {
  if (request.method !== 'GET') {
    return undefined;
  }
  return caches.default.match(request);
}

/**
 * Stores a cacheable response in the colo-local cache and returns the original.
 */
export function cacheResponse(context, info, response) {
  if (!isCacheable(info.request, response)) {
    return response;
  }
  const cacheable = withDefaultCacheControl(response.clone(), context.settings.resolvedCacheTtl);
  context.execCtx.waitUntil(caches.default.put(info.request, cacheable));
  return response;
}
