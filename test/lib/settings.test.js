import assert from 'node:assert/strict';
import { getSettings } from '../../src/lib/settings.js';

describe('getSettings', () => {
  it('uses defaults when unset', () => {
    assert.deepEqual(getSettings({}), {
      configTtlMs: 300000,
      resolvedCacheTtl: 300,
      maxInheritanceDepth: 6,
    });
  });

  it('parses string vars from wrangler', () => {
    assert.deepEqual(getSettings({
      MSM_CONFIG_TTL_SECONDS: '10',
      RESOLVED_CACHE_TTL_SECONDS: '20',
      MAX_INHERITANCE_DEPTH: '3',
    }), { configTtlMs: 10000, resolvedCacheTtl: 20, maxInheritanceDepth: 3 });
  });

  it('falls back on invalid, zero or negative values', () => {
    for (const bad of ['abc', '0', '-5', '', undefined]) {
      assert.equal(getSettings({ MAX_INHERITANCE_DEPTH: bad }).maxInheritanceDepth, 6);
    }
  });
});
