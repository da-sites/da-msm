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
    for (const bad of ['abc', '0', '-5', '', undefined, '1.5', '1garbage']) {
      assert.equal(getSettings({ MAX_INHERITANCE_DEPTH: bad }).maxInheritanceDepth, 6);
    }
  });
});
