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
import { Node } from './Node.js';

/**
 * Router that will match an incoming request to a handler.
 */
export class Router {
  #root;

  #nameSelector;

  constructor(nameSelector) {
    this.#root = new Node('');
    this.#nameSelector = nameSelector;
  }

  /**
   * Add a new handler for a given expression, e.g. `/:org/:site/*` or `/profile?org,site`.
   *
   * @param {string} expr expression
   * @param {function} handler handler
   * @returns {Router} this router
   */
  add(expr, handler) {
    const [path, query] = expr.split('?');
    const segs = path.split('/').slice(1);
    this.#root.add(segs, query, { name: this.#nameSelector(segs), handler });
    return this;
  }

  /**
   * Find the handler that should handle a request.
   *
   * @param {string} path path to match
   * @param {object} params query parameters object, containing keys and values
   * @returns {object} containing `handler` and `variables`, or `null`
   */
  match(path, params) {
    const segs = path.split('/').slice(1);
    const variables = new Map();
    const node = this.#root.match(segs, params, variables);

    const { value } = node ?? {};
    if (!value) {
      return null;
    }
    variables.set('route', value.name);
    return { handler: value.handler, variables: Object.fromEntries(variables) };
  }
}
