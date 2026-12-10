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
/**
 * Minimal path router. Routes match in registration order. A pattern is made of literal
 * segments, `:name` variables and an optional trailing `*` wildcard (zero or more segments).
 * Empty segments in the request path are ignored.
 */
function matchSegments(pattern, parts) {
  const params = {};
  for (let i = 0; i < pattern.length; i += 1) {
    const seg = pattern[i];
    if (seg === '*') {
      params.rest = parts.slice(i);
      return params;
    }
    if (i >= parts.length) {
      return null;
    }
    if (seg.startsWith(':')) {
      params[seg.slice(1)] = parts[i];
    } else if (seg !== parts[i]) {
      return null;
    }
  }
  return pattern.length === parts.length ? params : null;
}

export class Router {
  #routes = [];

  /**
   * @param {string} pattern e.g. `/egress` or `/:org/:site/*`
   * @param {function} handler handler
   * @returns {Router} this router
   */
  add(pattern, handler) {
    this.#routes.push({ pattern: pattern.split('/').filter(Boolean), handler });
    return this;
  }

  /**
   * @param {string} pathname request pathname
   * @returns {{handler: function, params: object}|null} match, or null. With a wildcard,
   *   `params.path` is the remaining path, with a trailing slash preserved.
   */
  match(pathname) {
    const parts = pathname.split('/').filter(Boolean);
    for (const { pattern, handler } of this.#routes) {
      const { rest, ...params } = matchSegments(pattern, parts) ?? { rest: null };
      if (rest !== null) {
        if (rest) {
          const trailing = rest.length && pathname.endsWith('/') ? '/' : '';
          params.path = `/${rest.join('/')}${trailing}`;
        }
        return { handler, params };
      }
    }
    return null;
  }
}
