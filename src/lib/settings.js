export const DEFAULTS = {
  configTtlSeconds: 5 * 60,
  resolvedCacheTtlSeconds: 5 * 60,
  maxInheritanceDepth: 6,
};

function positiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

export function getSettings(env) {
  return {
    configTtlMs: positiveInt(env.MSM_CONFIG_TTL_SECONDS, DEFAULTS.configTtlSeconds) * 1000,
    resolvedCacheTtl: positiveInt(env.RESOLVED_CACHE_TTL_SECONDS, DEFAULTS.resolvedCacheTtlSeconds),
    maxInheritanceDepth: positiveInt(env.MAX_INHERITANCE_DEPTH, DEFAULTS.maxInheritanceDepth),
  };
}
