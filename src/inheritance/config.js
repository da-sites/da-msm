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
const configCache = new Map();

export function clearConfigCache() {
  configCache.clear();
}

/**
 * Loads the satellite to base mapping from the org's MSM config.
 *
 * @param {object} context context
 * @param {string} org org
 * @param {Headers} headers headers forwarded to the admin API
 * @returns {Promise<Map<string, string>>} satellite to base
 */
export async function getMsmMapping(context, org, headers) {
  const { env, settings } = context;
  const cached = configCache.get(org);
  if (cached && Date.now() - cached.ts < settings.configTtlMs) {
    return cached.mapping;
  }

  const resp = await fetch(`${env.ADMIN_ORIGIN}/config/${org}/`, { headers });
  if (!resp.ok) {
    return new Map();
  }

  const config = await resp.json();
  const mapping = new Map();
  for (const row of config?.msm?.data ?? []) {
    const satellite = row.satellite ?? row.linked;
    const base = row.base ?? row.source;
    if (satellite) {
      mapping.set(satellite, base);
    }
  }
  configCache.set(org, { mapping, ts: Date.now() });

  return mapping;
}
