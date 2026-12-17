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

const LABEL = '[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?';
const HOSTNAME = new RegExp(`^(?:${LABEL}\\.)+${LABEL}$`, 'i');

/**
 * Whether `value` is a plain DNS host name with at least two labels: no scheme, port, path,
 * userinfo, or trailing dot. A numeric last label is rejected, so IPv4 literals are too. It must
 * parse to itself as a URL host, which rejects invalid punycode.
 */
function parsesAs(value) {
  try {
    return new URL(`https://${value}/`).hostname === value.toLowerCase();
  } catch {
    return false;
  }
}

export function isHostname(value) {
  return typeof value === 'string' && value.length <= 253 && HOSTNAME.test(value)
    && !/^\d+$/.test(value.slice(value.lastIndexOf('.') + 1)) && parsesAs(value);
}
