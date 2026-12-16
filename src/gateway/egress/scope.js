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
import { canWrite, readSource } from '../shared/backend.js';
import { readEffectiveConfig, rows, TRANSLATION_CONFIG } from '../shared/config.js';
import { getManifest } from '../shared/manifests.js';
import { GatewayError } from '../shared/response.js';
import { normalizePath } from './request.js';

const LOCATIONS_CONFIG = '/.da/loc/config/locations.json';

export function denied(code, message) {
  return new GatewayError(403, code, message);
}

export async function checkWrite(env, token, org, site, locations) {
  const results = await Promise.all(
    locations.map((location) => canWrite(env, token, org, site, location)),
  );
  const index = results.indexOf(false);
  if (index >= 0) {
    throw denied('forbidden-target', `no write on ${org}/${site}${locations[index]}`);
  }
}

export async function checkScope(env, token, org, site, locations) {
  const { status, json: sheet } = await readSource(env, token, org, site, LOCATIONS_CONFIG);
  const targets = new Set(status === 200
    ? rows(sheet, 'locations')
      .filter((row) => typeof row.source === 'string' && row.source.trim())
      .map((row) => normalizePath(typeof row.path === 'string' && row.path.trim() ? row.path.trim() : '/'))
    : []);
  const outside = locations.find((location) => !targets.has(location));
  if (outside) {
    throw denied('scope-invalid', `${outside} is not a target location of ${org}/${site}`);
  }
}

export async function checkConfigWrite(env, token, org, site) {
  if (!await canWrite(env, token, org, site, TRANSLATION_CONFIG)) {
    throw denied('forbidden-config', `no write on ${TRANSLATION_CONFIG} of ${org}/${site}`);
  }
}

export async function resolveConnector(env, token, org, site, id) {
  const config = await readEffectiveConfig(env, token, org, site);
  const listed = config && rows(config.sheet, 'connectors').some((row) => row.id?.trim() === id);
  const manifest = listed && await getManifest(env, id);
  if (!manifest) {
    throw denied('connector-not-allowed', `connector ${id} is not allowed for ${org}/${site}`);
  }
  return { config, manifest };
}
