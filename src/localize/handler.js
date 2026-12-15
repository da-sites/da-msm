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
import { findLocale, getLocales } from '../content/locale.js';
import { localize } from '../content/localize.js';
import { copyHeaders, isHtml, isJson } from '../lib/http.js';
import { withImageAuth } from '../lib/image-auth.js';

const notFound = () => new Response('Not found', { status: 404 });

/**
 * Overlay route `/localize/{org}/{site}/{path}`. A site sets it as its `content.overlay`; admin
 * tries it first and falls back to the content source on 401/403/404. For an HTML or JSON page
 * in a configured locale it returns the page, localized or as DA has it, so admin doesn't fetch
 * it again. Other paths and files are 404, so they come from the site's own content source.
 * It never returns 5xx: author and config errors are 422, anything that can't be read is 424.
 *
 * @param {object} context context
 * @param {object} info `request`, `org`, `site`, `path` and `queryString`
 * @returns {Promise<Response>} response
 */
export default async function handler(context, info) {
  const { env, log } = context;
  const {
    request, org, site, path, queryString,
  } = info;
  if (request.method !== 'GET') {
    return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET' } });
  }

  const headers = copyHeaders(request);
  headers.delete('If-None-Match');
  headers.delete('If-Modified-Since');
  try {
    const locale = findLocale(await getLocales(context, org, site, headers), path);
    if (!locale) {
      return notFound();
    }
    const page = await fetch(`${env.CONTENT_ORIGIN}/${org}/${site}${path}${queryString}`, {
      method: 'GET', headers, redirect: 'manual',
    });
    if (!page.ok) {
      page.body?.cancel();
      if ([401, 403, 404].includes(page.status)) {
        return notFound();
      }
      throw Object.assign(new Error(`page could not be loaded (${page.status})`), { statusCode: 424 });
    }
    if (!isHtml(page) && !isJson(page)) {
      page.body?.cancel();
      return notFound();
    }
    const { response } = await localize(context, info, page, locale, headers);
    return withImageAuth(response, env);
  } catch (e) {
    // Admin falls back to the content source on 401, and must not get 5xx.
    if (e.statusCode && e.statusCode < 500 && e.statusCode !== 401) {
      throw e;
    }
    log.error(`localize failed: ${org}/${site}${path}`, e);
    throw Object.assign(new Error(e.statusCode ? e.message : 'localization failed'), { statusCode: 424 });
  }
}
