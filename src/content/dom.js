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
import { parseHTML } from 'linkedom';

/**
 * The DOM used to parse DA's HTML: `{ DOMParser, Node, document }`, passed to the code that
 * needs it, the same way da-merge gets its DOM.
 */
export const dom = (() => {
  const { DOMParser, Node, document } = parseHTML('<!DOCTYPE html><html><head></head><body></body></html>');
  return { DOMParser, Node, document };
})();

/**
 * Returns the outer HTML of `root` with `&` escaped in attribute values. linkedom writes them
 * as is, so a value holding the text `&copy;` would come back as `©`; it already escapes `"`.
 * The DOM is left as it was.
 */
function outerHtml(root, inner) {
  const changed = [];
  // Walks child nodes rather than querySelectorAll, which skips template content.
  const visit = (el) => {
    [...el.attributes].forEach(({ name, value }) => {
      if (value.includes('&')) {
        changed.push([el, name, value]);
        el.setAttribute(name, value.replace(/&/g, '&amp;'));
      }
    });
    [...el.childNodes].filter((node) => node.nodeType === node.ELEMENT_NODE).forEach(visit);
  };
  visit(root);
  const html = inner ? root.innerHTML : root.outerHTML;
  changed.forEach(([el, name, value]) => el.setAttribute(name, value));
  return html;
}

/**
 * Parses DA's HTML. linkedom returns an empty body for HTML without `<html>`, so body-only
 * HTML and fragments are wrapped first.
 *
 * @returns {{doc: Document, serialize: function(): string}} the document, and a function that
 * returns the HTML in the same shape it came in
 */
export function parseDaHtml(html, { DOMParser }) {
  const hasHtml = /^\s*(<!doctype[^>]*>\s*)?<html[\s>]/i.test(html);
  const hasBody = !hasHtml && /^\s*<body[\s>]/i.test(html);
  let wrapped = html;
  if (!hasHtml) {
    wrapped = hasBody ? `<html>${html}</html>` : `<html><body>${html}</body></html>`;
  }
  const doc = new DOMParser().parseFromString(wrapped, 'text/html');
  const serialize = () => {
    if (hasHtml) {
      const doctype = /^\s*<!doctype/i.test(html) ? '<!DOCTYPE html>\n' : '';
      return `${doctype}${outerHtml(doc.documentElement)}`;
    }
    return outerHtml(doc.body, !hasBody);
  };
  return { doc, serialize };
}
