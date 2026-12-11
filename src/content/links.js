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
import { isInFolder } from './locale.js';

const LINK = /^(https?:\/\/([^/?#]+))?(\/(?!\/)[^?#]*)?([?#].*)?$/i;
const ANCHOR = /^<a\s/i;
const CLOSE = /^<\/a\s*>$/i;
const HREF = /(\shref=")([^"]*)(")/i;
const PARTS = /<(script|style|template|noscript|iframe)\b[\s\S]*?<\/\1\s*>|<!--[\s\S]*?-->|<(?:[^>"']|"[^"]*"|'[^']*')*>|[^<]+|</gi;

/**
 * Splits serialized HTML into parts. `skip` parts are comments and the whole of script,
 * style, template, noscript and iframe elements, which must be left unchanged.
 *
 * @returns {{kind: 'skip'|'tag'|'text', value: string}[]} parts, in order
 */
function splitHtml(html) {
  return [...html.matchAll(PARTS)].map(([value, skipped]) => {
    if (skipped || value.startsWith('<!--')) {
      return { kind: 'skip', value };
    }
    return { kind: value.startsWith('<') ? 'tag' : 'text', value };
  });
}

function isOwnHost(host, { org, site }) {
  const suffix = `--${site}--${org}.`.toLowerCase();
  const name = host.toLowerCase();
  const at = name.indexOf(suffix);
  return at > 0
    && /^[a-z0-9-]+$/.test(name.slice(0, at))
    && /^(aem|hlx)\.(page|live)$/.test(name.slice(at + suffix.length));
}

/**
 * Moves a same-site link from an upstream locale folder to the requested locale.
 * The longest configured folder owns a path; only links owned by a `links-from` folder move.
 *
 * @param {string} href link
 * @param {object} target `{ org, site, locale, linksFrom, folders }`
 * @returns {string} localized link, or the link unchanged
 */
export function localizeHref(href, target) {
  const match = href.match(LINK);
  if (!match || !(match[1] || match[3])) {
    return href;
  }
  const [, origin = '', host, path = '/', suffix = ''] = match;
  if (host && !isOwnHost(host, target)) {
    return href;
  }

  const { locale, linksFrom, folders } = target;
  if (locale !== '/' && isInFolder(path, locale)) {
    return href;
  }
  const owner = [...linksFrom, ...folders]
    .filter((folder) => folder !== '/' && isInFolder(path, folder))
    .sort((a, b) => b.length - a.length)[0];
  if (!owner || !linksFrom.includes(owner)) {
    return href;
  }

  const rest = path.slice(owner.length);
  const localized = locale === '/' ? rest || '/' : `${locale}${rest}`;
  // Leave the link alone if the new path could be read as `//host` by a browser.
  if (/^\/[/\\&\s]/.test(localized)) {
    return href;
  }
  return `${origin}${localized}${suffix}`;
}

/**
 * Localizes `a[href]` links in HTML. Link text that repeats the old link is updated too.
 * Comments and script, style, template, noscript and iframe content are left unchanged.
 *
 * @returns {string} html
 */
export function localizeLinks(html, target) {
  if (!target.linksFrom.length) {
    return html;
  }
  const parts = splitHtml(html);
  const out = parts.map((part) => part.value);
  parts.forEach((part, idx) => {
    const href = part.kind === 'tag' && ANCHOR.test(part.value) && part.value.match(HREF)?.[2];
    if (!href) {
      return;
    }
    const localized = localizeHref(href, target);
    if (localized === href) {
      return;
    }
    out[idx] = part.value.replace(HREF, (m, start, value, end) => `${start}${localized}${end}`);
    const [text, close] = [parts[idx + 1], parts[idx + 2]];
    if (text?.kind === 'text' && CLOSE.test(close?.value ?? '') && text.value.trim() === href) {
      out[idx + 1] = text.value.replace(href, () => localized);
    }
  });
  return out.join('');
}
