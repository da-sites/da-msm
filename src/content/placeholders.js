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
// Ported from da-nx nx/blocks/loc/utils/placeholders.js, which resolved placeholders during
// rollout. The rules for keys, values and token places are kept so existing content keeps working.

const TOKEN = /\{\{\s*([A-Za-z][\w.-]*)\s*\}\}/g;
const KEY = /^[A-Za-z][\w.-]*$/;
const VALUE = /^[\p{L}\p{M}\p{N} .,'-]{0,100}$/u;
const SLUG = /^[A-Za-z0-9-]+$/;
const HAS_HOST = /^([a-z][a-z0-9+.-]*:|\/\/)/i;
const AFTER_HOST = /^(https?:)?\/\/[^/?#]+[/?#]/i;
const URL_LIKE = /^(https?:\/\/|\/)(?:\{\{\s*[A-Za-z][\w.-]*\s*\}\}|\S)*$/i;
const ENCODED_TOKEN = /%7B%7B((?:%20|\s)*[A-Za-z][\w.-]*(?:%20|\s)*)%7D%7D/gi;
const DANGLING = /\{\{|\}\}/;
const TEXT_ATTRS = { a: ['title'], img: ['alt', 'title'] };
const LINK_ATTRS = { a: ['href'], img: ['src'] };
const SPLIT_SCOPE = 'p, li, td, th, h1, h2, h3, h4, h5, h6, div';
const SKIPPED_ELEMENTS = 'script, style, noscript, template, iframe, object, embed';
const DA_METADATA_SELECTOR = 'body > .da-metadata';

const countTokens = (str) => [...str.matchAll(TOKEN)].length;

export function hasTokens(content) {
  if (!content || !content.includes('{{')) {
    return false;
  }
  return content.search(TOKEN) !== -1;
}

/**
 * Whether content may hold placeholders, including tokens split by formatting and
 * URL-encoded tokens in HTML, which are checked once the page is parsed.
 */
export function mayHaveTokens(content, isJson) {
  return hasTokens(content) || (!isJson
    && (/%7B%7B/i.test(content) || hasTokens(content.replace(/<[^>]*>/g, ''))));
}

function placeholderError(message) {
  return Object.assign(new Error(message), { statusCode: 422 });
}

function rowError(line, key, value, duplicate) {
  if (duplicate) {
    return `${line} duplicates key "${key}"`;
  }
  if (value === undefined || value === '') {
    return `${line} has no value for "${key}"`;
  }
  if (typeof value !== 'string') {
    return `${line} value for "${key}" must be text`;
  }
  if (!VALUE.test(value)) {
    return `${line} value for "${key}" may only contain letters, digits, spaces and . , ' - (up to 100 characters)`;
  }
  return null;
}

function validateSheet(name, sheet) {
  if (!sheet || typeof sheet !== 'object' || !Array.isArray(sheet.data)) {
    return { error: `${name} is not a valid sheet` };
  }
  if (Number.isInteger(sheet.total) && sheet.total > sheet.data.length) {
    return { error: `${name} is incomplete (${sheet.data.length} of ${sheet.total} rows)` };
  }
  // Sheets often hold UI strings too, so a row that breaks a rule only fails pages using its key.
  const values = new Map();
  sheet.data.forEach((row, idx) => {
    const raw = row?.key ?? row?.Key;
    const key = typeof raw === 'string' ? raw.trim() : raw;
    if (typeof key === 'string' && KEY.test(key)) {
      const value = row.value ?? row.Value ?? row.text ?? row.Text;
      const error = rowError(`${name} row ${idx + 1}`, key, value, values.has(key));
      values.set(key, error ? { error } : value);
    }
  });
  return { values };
}

/**
 * Loads the requested site's placeholder sheet for a locale. For a multi-sheet workbook,
 * the first sheet is read.
 *
 * @returns {Promise<Map<string, string|{error: string}>|null>} values by key, where a key
 * whose row breaks a rule maps to its error; null if the sheet doesn't exist and isn't
 * `required`
 */
export async function loadPlaceholders(context, info, sheetPath, headers, required) {
  const { env } = context;
  const { org, site } = info;
  const resp = await fetch(`${env.CONTENT_ORIGIN}/${org}/${site}${sheetPath}`, {
    method: 'GET', headers, redirect: 'manual',
  }).catch(() => null);
  if (resp?.status === 404) {
    resp.body?.cancel();
    if (required) {
      throw placeholderError(`placeholders sheet ${sheetPath} not found`);
    }
    return null;
  }
  if (!resp?.ok) {
    resp?.body?.cancel();
    const reason = resp?.status ?? 'network error';
    throw Object.assign(new Error(`placeholders ${sheetPath} could not be loaded (${reason})`), { statusCode: 424 });
  }
  const text = await resp.text().catch(() => null);
  if (text === null) {
    throw Object.assign(new Error(`placeholders ${sheetPath} could not be loaded (body)`), { statusCode: 424 });
  }
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    // An invalid sheet is reported below.
  }
  const sheet = json?.[':type'] === 'multi-sheet' ? json[json[':names']?.[0]] : json;
  const { values, error } = validateSheet(sheetPath, sheet);
  if (error) {
    throw placeholderError(`placeholders: ${error}`);
  }
  return values;
}

function createReplacer(values, errors) {
  const lookup = (key, location) => {
    const value = values.get(key);
    if (typeof value === 'string') {
      return value;
    }
    errors.push(value ? `${value.error} (${location})` : `missing value for {{${key}}} (${location})`);
    return undefined;
  };

  const expandText = (template, location) => template
    .replace(TOKEN, (match, key) => lookup(key, location) ?? match);

  const expandLink = (template, location) => template.replace(TOKEN, (match, key, offset) => {
    const prefix = template.slice(0, offset).trim();
    if (!prefix || (HAS_HOST.test(prefix) && !AFTER_HOST.test(prefix))) {
      errors.push(`{{${key}}} must come after the start of a link and its host, such as /path/{{${key}}} (${location})`);
      return match;
    }
    const value = lookup(key, location);
    if (value === undefined) {
      return match;
    }
    if (SLUG.test(value)) {
      return value;
    }
    errors.push(`{{${key}}} in a link may only contain A-Z, a-z, 0-9 and - (${location})`);
    return match;
  });

  return { expandText, expandLink };
}

function describe(el) {
  const block = el.closest('main > div > div[class]');
  const tag = `<${el.tagName.toLowerCase()}>`;
  return block && block !== el ? `${tag} in ${block.className.trim().split(/\s+/)[0]} block` : tag;
}

const isUrlLike = (str) => URL_LIKE.test(str.trim());
const decodeBraces = (str) => str.replace(ENCODED_TOKEN, (m, inner) => `{{${inner.replace(/%20/gi, ' ')}}}`);

function textSlot({ template, set, location }) {
  return {
    template, set, link: isUrlLike(template), location,
  };
}

function textNodes(root, Node) {
  const found = [];
  const walk = (node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        found.push(child);
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        walk(child);
      }
    }
  };
  walk(root);
  return found;
}

function hasSplitToken(scope, Node) {
  const own = textNodes(scope, Node).reduce((sum, node) => sum + countTokens(node.data), 0);
  return countTokens(scope.textContent) > own;
}

/**
 * Collects the places in a parsed DA page that hold placeholders: text, `alt`/`title` on
 * images, `title` on links, `href` on links and `src` on images. Script and similar content
 * and the DA system metadata block are skipped.
 */
function compileHtml(doc, { Node }) {
  const systemMetadata = doc.querySelector(DA_METADATA_SELECTOR);
  const slots = [];
  const errors = [];
  const checked = new Set();

  const visit = (node) => {
    for (const child of node.childNodes) {
      if (child.nodeType === Node.TEXT_NODE) {
        const { data } = child;
        if (hasTokens(data)) {
          slots.push(textSlot({
            template: data,
            set: (value) => { child.data = value; },
            location: `text in ${describe(child.parentElement)}`,
          }));
        }
        const scope = DANGLING.test(data.replace(TOKEN, ''))
          && (child.parentElement.closest(SPLIT_SCOPE) || child.parentElement);
        if (scope && !checked.has(scope)) {
          checked.add(scope);
          if (hasSplitToken(scope, Node)) {
            errors.push(`placeholder is split by formatting (${describe(scope)})`);
          }
        }
      } else if (child.nodeType === Node.ELEMENT_NODE
        && child !== systemMetadata && !child.matches(SKIPPED_ELEMENTS)) {
        const tag = child.localName;
        [...(TEXT_ATTRS[tag] || []), ...(LINK_ATTRS[tag] || [])].forEach((name) => {
          const original = child.getAttribute(name);
          if (!original) {
            return;
          }
          const link = LINK_ATTRS[tag]?.includes(name);
          const template = link ? decodeBraces(original) : original;
          if (hasTokens(template)) {
            slots.push({
              template,
              set: (value) => child.setAttribute(name, value),
              link,
              location: `${name} on ${describe(child)}`,
            });
          }
        });
        visit(child);
      }
    }
  };
  visit(doc.body);
  return { slots, errors };
}

function apply({ slots, errors: compileErrors }, values) {
  const errors = [...compileErrors];
  const { expandText, expandLink } = createReplacer(values, errors);
  const results = slots.map(({ template, link, location }) => (
    link ? expandLink(template, location) : expandText(template, location)));
  if (errors.length) {
    throw placeholderError(`placeholders: ${errors.join('; ')}`);
  }
  slots.forEach((slot, idx) => slot.set(results[idx]));
  return slots.length > 0;
}

/**
 * Replaces placeholders in a parsed DA page.
 *
 * @returns {boolean} whether anything was replaced
 */
export function replaceInDocument(doc, values, dom) {
  return apply(compileHtml(doc, dom), values);
}

/**
 * Replaces placeholders in the string cells of a JSON sheet. Keys, other value types and
 * `:` properties are kept.
 *
 * @returns {string|null} the new JSON, or null if it isn't JSON or nothing was replaced
 */
export function replaceInJson(content, values) {
  let json;
  try {
    json = JSON.parse(content);
  } catch {
    return null;
  }
  const slots = [];
  const walk = (parent, key, path) => {
    const value = parent[key];
    if (typeof value === 'string') {
      if (hasTokens(value)) {
        const set = (v) => {
          // eslint-disable-next-line no-param-reassign
          parent[key] = v;
        };
        slots.push(textSlot({ template: value, set, location: path }));
      }
      return;
    }
    if (!value || typeof value !== 'object') {
      return;
    }
    Object.keys(value).forEach((child) => {
      if (child.startsWith(':')) {
        return;
      }
      const childPath = Array.isArray(value) ? `${path}[${child}]` : [path, child].filter(Boolean).join('.');
      walk(value, child, childPath);
    });
  };
  walk({ json }, 'json', '');
  return apply({ slots, errors: [] }, values) ? JSON.stringify(json) : null;
}
