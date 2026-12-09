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
import { mergeChain } from '../inheritance/merge.js';
import { fetchJson } from '../lib/http.js';

/**
 * Merges the redirects of a site and its ancestors. The nearest site wins.
 *
 * @returns {Promise<Response|null>} merged response, or null if nothing resolved
 */
export async function mergedRedirects(context, info, sites, fetchOpts) {
  const { env, settings } = context;
  const { org, path, queryString } = info;
  const results = await Promise.all(
    sites.map((s) => fetchJson(`${env.CONTENT_ORIGIN}/${org}/${s}${path}${queryString}`, fetchOpts)),
  );
  const merged = mergeChain(results);
  if (!merged) {
    return null;
  }
  return new Response(JSON.stringify(merged), {
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': `public, max-age=${settings.resolvedCacheTtl}`,
    },
  });
}
