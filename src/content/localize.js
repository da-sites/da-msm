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
import { dom, parseDaHtml } from './dom.js';
import { localizeLinks } from './links.js';
import {
  loadPlaceholders, mayHaveTokens, replaceInDocument, replaceInJson,
} from './placeholders.js';

async function getValues(context, info, locale, headers) {
  if (!locale.placeholders) {
    throw Object.assign(
      new Error(`msm-locales: placeholders for ${locale.locale} must be a .json path in the site`),
      { statusCode: 422 },
    );
  }
  return loadPlaceholders(context, info, locale.placeholders, headers, locale.placeholdersRequired);
}

async function transform(context, info, body, html, locale, headers) {
  const { org, site } = info;
  const tokens = mayHaveTokens(body, !html);
  const values = tokens ? await getValues(context, info, locale, headers) : null;
  if (!html) {
    return values ? replaceInJson(body, values) : null;
  }
  const target = { ...locale, org, site };
  if (!values && !target.linksFrom.length) {
    return null;
  }
  const { doc, serialize } = parseDaHtml(body, dom);
  const replaced = values ? replaceInDocument(doc, values, dom) : false;
  const moved = localizeLinks(doc, target);
  // Only serialize when something changed: linkedom can reorder attributes.
  return replaced || moved ? serialize() : null;
}

/**
 * Replaces placeholders and localizes links in a successful HTML or JSON response for the
 * requested locale, using the requested site's placeholder sheet. Other responses, and pages
 * where nothing changes, are returned with their original content.
 *
 * @param {object} context context
 * @param {object} info request info: `org`, `site`, `path`
 * @param {Response} response the page
 * @param {object} locale matched `msm-locales` row, see `findLocale`
 * @param {Headers} headers headers forwarded to the content origin
 * @returns {Promise<{response: Response, changed: boolean}>} result
 */
export async function localize(context, info, response, locale, headers) {
  const html = isHtml(response);
  if (response.status !== 200 || !(html || isJson(response)) || info.path === locale.placeholders) {
    return { response, changed: false };
  }

  const body = await response.text();
  const content = await transform(context, info, body, html, locale, headers);
  const changed = content !== null;
  const out = new Headers(response.headers);
  if (changed) {
    ['Content-Length', 'ETag', 'Last-Modified'].forEach((name) => out.delete(name));
  }
  return {
    response: new Response(changed ? content : body, {
      status: response.status,
      statusText: response.statusText,
      headers: out,
    }),
    changed,
  };
}
