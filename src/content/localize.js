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
import { isHtml, isJson } from '../lib/http.js';
import { localizeLinks } from './links.js';
import {
  hasTokens, loadPlaceholders, replaceInHtml, replaceInJson,
} from './placeholders.js';

/**
 * Replaces placeholders and localizes links in a successful HTML or JSON response for the
 * requested locale. Other responses are returned unchanged.
 *
 * @param {object} context context
 * @param {object} info request info
 * @param {Response} response selected direct or inherited response
 * @param {object} locale matched `msm-locales` row, see `findLocale`
 * @param {string[]} sites the site and its ancestors, nearest first
 * @param {Headers} headers headers forwarded to the content origin
 * @returns {Promise<Response>} response
 */
export async function localize(context, info, response, locale, sites, headers) {
  const { log } = context;
  const { org, site, path } = info;
  const html = isHtml(response);
  if (response.status !== 200 || !(html || isJson(response)) || path === locale.placeholders) {
    return response;
  }

  const body = await response.text();
  let content = body;
  let unresolved = 0;
  if (hasTokens(body)) {
    if (!locale.placeholders) {
      throw Object.assign(
        new Error(`msm-locales: placeholders for ${locale.locale} must be a .json path in the site`),
        { statusCode: 422 },
      );
    }
    const placeholders = await loadPlaceholders(
      context,
      info,
      sites,
      locale.placeholders,
      headers,
      locale.placeholdersRequired,
    );
    const replaced = html ? replaceInHtml(body, placeholders) : replaceInJson(body, placeholders);
    ({ content, unresolved } = replaced ?? { content: body, unresolved: 0 });
  }
  if (html) {
    content = localizeLinks(content, { ...locale, org, site });
  }
  if (unresolved) {
    log.info(`${unresolved} placeholder(s) without a value in ${org}/${site}${path}`);
  }

  const out = new Headers(response.headers);
  ['Content-Length', 'ETag', 'Last-Modified'].forEach((name) => out.delete(name));
  return new Response(content, {
    status: response.status,
    statusText: response.statusText,
    headers: out,
  });
}
