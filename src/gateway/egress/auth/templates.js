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
import { GatewayError } from '../../shared/response.js';

const PLACEHOLDER = /\{\{([a-zA-Z][a-zA-Z0-9_-]*)\}\}/g;

export function fill(template, values) {
  if (typeof template === 'string') {
    return template.replace(PLACEHOLDER, (match, name) => {
      if (typeof values[name] !== 'string' || !values[name]) {
        throw new GatewayError(409, 'secret-missing', `a credential the auth profile needs is not set: ${name}`);
      }
      return values[name];
    });
  }
  if (Array.isArray(template)) {
    return template.map((value) => fill(value, values));
  }
  if (template && typeof template === 'object') {
    return Object.fromEntries(Object.entries(template).map(([k, v]) => [k, fill(v, values)]));
  }
  return template;
}

export function readPointer(doc, pointer) {
  if (typeof pointer !== 'string' || !pointer.startsWith('/')) {
    return undefined;
  }
  return pointer.slice(1).split('/')
    .map((token) => token.replaceAll('~1', '/').replaceAll('~0', '~'))
    .reduce((node, key) => (node && typeof node === 'object' && Object.hasOwn(node, key) ? node[key] : undefined), doc);
}
