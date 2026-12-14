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
import { getAncestorChain } from '../inheritance/chain.js';
import { getMsmMapping } from '../inheritance/config.js';
import { MERGE_PATH_RE } from '../inheritance/merge.js';
import { cacheResponse, matchCached } from '../lib/cache.js';
import { copyHeaders } from '../lib/http.js';
import { withImageAuth } from '../lib/image-auth.js';
import { findLocale, getLocales } from './locale.js';
import { localize } from './localize.js';
import { probeAncestors } from './probe.js';
import { mergedRedirects } from './redirects.js';

/**
 * Serves `/{org}/{site}/{path}` from the satellite, inheriting from its ancestors on 404.
 * Pages in a locale of the site's `msm-locales` config get their placeholders and links
 * localized and are not cached.
 *
 * @param {object} context context
 * @param {object} info `request`, `org`, `site`, `path` and `queryString`
 * @returns {Promise<Response>} response
 */
export default async function handler(context, info) {
  const { env, settings } = context;
  const {
    request, org, site, path, queryString,
  } = info;

  const headers = copyHeaders(request);
  const locale = request.method === 'GET' && !MERGE_PATH_RE.test(path)
    ? findLocale(await getLocales(context, org, site, headers), path)
    : null;

  if (!locale) {
    const cached = await matchCached(request);
    if (cached) {
      return withImageAuth(cached, env);
    }
  } else {
    // A placeholder value can change while the page doesn't, so always fetch the full page.
    headers.delete('If-None-Match');
    headers.delete('If-Modified-Since');
  }

  const mapping = await getMsmMapping(context, org, headers);
  const ancestors = getAncestorChain(mapping, site, settings.maxInheritanceDepth);
  const sites = [site, ...ancestors];
  const respond = async (response) => {
    if (locale) {
      const localized = await localize(context, info, response, locale, headers);
      return withImageAuth(localized.response, env);
    }
    return cacheResponse(context, info, withImageAuth(response, env));
  };

  const body = request.body ? await request.arrayBuffer() : null;
  const fetchOpts = {
    method: request.method, headers, body, redirect: 'manual',
  };

  if (ancestors.length && MERGE_PATH_RE.test(path)) {
    const merged = await mergedRedirects(context, info, sites, fetchOpts);
    if (merged) {
      return respond(merged);
    }
  }

  const satelliteResponse = await fetch(
    `${env.CONTENT_ORIGIN}/${org}/${site}${path}${queryString}`,
    fetchOpts,
  );
  if (satelliteResponse.status !== 404) {
    return respond(satelliteResponse);
  }
  if (!ancestors.length) {
    return satelliteResponse;
  }

  const inherited = await probeAncestors(context, info, ancestors, headers);
  return inherited ? respond(inherited) : satelliteResponse;
}
