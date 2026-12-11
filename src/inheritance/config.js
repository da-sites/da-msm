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
 * Loads the org's MSM config: the satellite to base mapping and the raw `msm-locales` rows.
 * A missing or unreadable config (4xx) means no MSM config. A server error or rate limit
 * fails the request, because serving without the config could skip inheritance or
 * leave a locale's placeholders unfilled.
 *
 * @param {object} context context
 * @param {string} org org
 * @param {Headers} headers headers forwarded to the admin API
 * @returns {Promise<{mapping: Map<string, string>, locales: object[]}>} config
 */
export async function getMsmConfig(context, org, headers) {
  const { env, settings } = context;
  const cached = configCache.get(org);
  if (cached && Date.now() - cached.ts < settings.configTtlMs) {
    return cached.config;
  }

  const configHeaders = new Headers(headers);
  configHeaders.delete('If-None-Match');
  configHeaders.delete('If-Modified-Since');
  const resp = await fetch(`${env.ADMIN_ORIGIN}/config/${org}/`, { headers: configHeaders });
  if (resp.status === 429 || resp.status >= 500) {
    throw Object.assign(new Error(`MSM config could not be loaded (${resp.status})`), { statusCode: 502 });
  }
  if (!resp.ok) {
    const empty = { mapping: new Map(), locales: [] };
    // A missing config is the same for every caller; a 401/403 depends on who is asking.
    if (resp.status === 404) {
      configCache.set(org, { config: empty, ts: Date.now() });
    }
    return empty;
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
  const locales = config?.['msm-locales']?.data ?? [];
  configCache.set(org, { config: { mapping, locales }, ts: Date.now() });

  return { mapping, locales };
}
