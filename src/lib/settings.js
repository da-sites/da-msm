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
