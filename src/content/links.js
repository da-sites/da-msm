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
const SKIPPED = 'script, style, noscript, template, iframe, object, embed, body > .da-metadata';

function isOwnHost(host, { org, site }) {
  const suffix = `--${site}--${org}.`.toLowerCase();
  const name = host.toLowerCase();
  const at = name.indexOf(suffix);
  return at > 0
    && /^[a-z0-9-]+$/.test(name.slice(0, at))
    && /^(aem|hlx)\.(page|live)$/.test(name.slice(at + suffix.length));
}

function parseLink(link) {
  const match = link.match(LINK);
  if (!match || !(match[1] || match[3])) {
    return null;
  }
  const [, origin = '', host = '', path = '', suffix = ''] = match;
  return {
    origin, host, path, suffix,
  };
}

// Translation can turn a root-relative link into a full URL on the site's host but leave its
// text alone, so text that only adds or drops the host still counts as repeating the link.
function repeatsLink(text, href) {
  if (text === href) {
    return true;
  }
  const shown = parseLink(text);
  const link = parseLink(href);
  return Boolean(shown) && Boolean(shown.host) !== Boolean(link.host)
    && shown.path === link.path && shown.suffix === link.suffix;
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
  const parts = parseLink(href);
  if (!parts) {
    return href;
  }
  const { origin, host, suffix } = parts;
  const path = parts.path || '/';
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
  if (/^\/[/\\\s]/.test(localized)) {
    return href;
  }
  return `${origin}${localized}${suffix}`;
}

/**
 * Localizes `a[href]` links in a parsed DA page. Link text that repeats the old link is
 * updated too. Links inside script and similar elements and the DA system metadata are kept.
 *
 * @returns {boolean} whether any link changed
 */
export function localizeLinks(doc, target) {
  if (!target.linksFrom.length) {
    return false;
  }
  let changed = false;
  doc.body.querySelectorAll('a[href]').forEach((a) => {
    if (a.closest(SKIPPED)) {
      return;
    }
    const href = a.getAttribute('href');
    const localized = localizeHref(href, target);
    if (localized === href) {
      return;
    }
    a.setAttribute('href', localized);
    changed = true;
    const textOnly = [...a.childNodes].every((node) => node.nodeType === node.TEXT_NODE);
    const text = a.textContent.trim();
    if (textOnly && repeatsLink(text, href)) {
      const localizedText = localizeHref(text, target);
      // eslint-disable-next-line no-param-reassign
      a.textContent = a.textContent.replace(text, () => localizedText);
    }
  });
  return changed;
}
