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
import { MANIFESTS } from '../manifests/index.js';
import { GatewayError } from './response.js';

export async function getManifest(env, id) {
  const entry = Object.hasOwn(env.CONNECTORS ?? {}, id) ? env.CONNECTORS[id] : null;
  if (!entry) {
    return null;
  }
  const { version, integrity } = entry;
  const manifest = Object.hasOwn(MANIFESTS, `${id}@${version}`) ? MANIFESTS[`${id}@${version}`] : null;
  if (!manifest) {
    throw new GatewayError(502, 'backend-error', `manifest of ${id}@${version} is not available`);
  }
  if (manifest.integrity !== integrity || manifest.version !== version) {
    throw new GatewayError(502, 'backend-error', `manifest of ${id}@${version} does not match the allow list`);
  }
  return structuredClone(manifest);
}
