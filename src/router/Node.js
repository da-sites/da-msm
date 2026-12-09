/*
 * Copyright 2025 Adobe. All rights reserved.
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
 * Node in the router tree, either intermediate or leaf.
 */
export class Node {
  /**
   * Label for this node.
   */
  #label;

  /**
   * Literal children of this node.
   */
  #children;

  /**
   * Query parameters for this node.
   */
  #paramNames;

  /**
   * Star node (i.e. `/*`)
   */
  #star;

  /**
   * Variable node (e.g. `/:org`)
   */
  #variable;

  /**
   * Value associated with node, null for intermediate leafs.
   */
  #value;

  constructor(label) {
    this.#label = label;
    this.#children = [];
  }

  #getOrCreateChild(seg) {
    if (seg === '*') {
      if (!this.#star) {
        this.#star = new Node(seg);
      }
      return this.#star;
    }
    if (seg.startsWith(':')) {
      if (!this.#variable) {
        this.#variable = new Node(seg.substring(1));
      }
      return this.#variable;
    }
    let ret = this.#children.find((child) => child.#label === seg);
    if (!ret) {
      ret = new Node(seg);
      this.#children.push(ret);
    }
    return ret;
  }

  /**
   * Store a value in a node
   *
   * @param {string[]} segs array of path segments
   * @param {string} query query string
   * @param {object} value value to associate with the node
   * @returns
   */
  add(segs, query, value) {
    if (segs.length === 0) {
      this.#paramNames = query?.split(',') ?? undefined;
      this.#value = value;
      return this;
    }
    const seg = segs.shift();
    return this.#getOrCreateChild(seg).add(segs, query, value);
  }

  get value() {
    return this.#value;
  }

  /**
   * Extracts query parameters from the query string and populates the variables map.
   *
   * @param {object} params query parameters object, containing keys and values
   * @param {Map} variables map to populate with key-value pairs extracted from the query string
   * @private
   */
  #extractParams(params, variables) {
    if (this.#paramNames && params) {
      this.#paramNames.forEach((name) => {
        const value = params[name];
        if (value) {
          variables.set(name, value);
        }
      });
    }
  }

  /**
   * Matches a path by traversing a tree of nodes.
   *
   * @param {string[]} segs path segments to match
   * @param {object} params search object, containing keys and values
   * @param {Map} variables variables extracted while matching
   * @returns {Node} matching node or null
   */
  match(segs, params, variables) {
    if (segs.length === 0) {
      this.#extractParams(params, variables);
      return this;
    }

    const [seg, ...rest] = segs;

    // find exact match
    const next = this.#children.find((child) => child.#label === seg);
    if (next) {
      const match = next.match(rest, params, variables);
      if (match?.value) {
        return match;
      }
    }

    // use variable extracting match (e.g. ':org'), which never matches an empty segment
    if (this.#variable && seg) {
      const key = this.#variable.#label;
      variables.set(key, seg);
      return this.#variable.match(rest, params, variables);
    }

    // use trailing '*' match
    if (this.#star) {
      variables.set('path', `/${segs.join('/')}`);
      return this.#star;
    }
    return null;
  }
}
