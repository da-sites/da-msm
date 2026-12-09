import { getSettings } from '../lib/settings.js';

const configCache = new Map();

export function clearConfigCache() {
  configCache.clear();
}

export async function getMsmMapping(org, headers, env) {
  const cached = configCache.get(org);
  if (cached && Date.now() - cached.ts < getSettings(env).configTtlMs) {
    return cached.mapping;
  }

  const configUrl = `${env.ADMIN_ORIGIN}/config/${org}/`;
  const resp = await fetch(configUrl, { headers });
  if (!resp.ok) return new Map();

  const config = await resp.json();
  const mapping = new Map();
  for (const row of config?.msm?.data ?? []) {
    const satellite = row.satellite ?? row.linked;
    const base = row.base ?? row.source;
    if (satellite) mapping.set(satellite, base);
  }
  configCache.set(org, { mapping, ts: Date.now() });

  return mapping;
}
