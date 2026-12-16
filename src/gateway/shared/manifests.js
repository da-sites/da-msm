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
import { GatewayError } from './response.js';

const JSDELIVR = 'https://cdn.jsdelivr.net/npm';

const manifests = new Map();

async function fetchManifest(id, { version, integrity }) {
  const url = `${JSDELIVR}/@adobe/aem-translation-connector-${id}@${version}/dist/connector.json`;
  let manifest;
  try {
    const res = await fetch(url);
    manifest = res.ok ? await res.json() : null;
  } catch {
    manifest = null;
  }
  if (!manifest) {
    throw new GatewayError(502, 'backend-error', `manifest of ${id}@${version} is not available`);
  }
  if (manifest.integrity !== integrity) {
    throw new GatewayError(502, 'backend-error', `manifest of ${id}@${version} does not match the allow list`);
  }
  return manifest;
}

export function getManifest(env, id) {
  const entry = Object.hasOwn(env.CONNECTORS ?? {}, id) ? env.CONNECTORS[id] : null;
  if (!entry) {
    return null;
  }
  const key = `${id}@${entry.version}#${entry.integrity}`;
  if (!manifests.has(key)) {
    const manifest = fetchManifest(id, entry);
    manifests.set(key, manifest);
    manifest.catch(() => manifests.delete(key));
  }
  return manifests.get(key);
}

export function clearManifestCache() {
  manifests.clear();
}
