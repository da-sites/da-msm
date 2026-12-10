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
import {
  MERGE_PATH_RE, mergeChain, mergeRows, mergeSheetJson,
} from '../../src/inheritance/merge.js';

describe('merge', () => {
  it('matches redirect paths only', () => {
    assert.ok(MERGE_PATH_RE.test('/redirects'));
    assert.ok(MERGE_PATH_RE.test('/redirects.json'));
    assert.ok(!MERGE_PATH_RE.test('/redirects/x'));
    assert.ok(!MERGE_PATH_RE.test('/other'));
  });

  describe('mergeRows', () => {
    it('handles missing sides', () => {
      assert.deepEqual(mergeRows(undefined, [{ a: 1 }]), [{ a: 1 }]);
      assert.deepEqual(mergeRows([{ a: 1 }], []), [{ a: 1 }]);
      assert.deepEqual(mergeRows(undefined, undefined), []);
      assert.deepEqual(mergeRows([], undefined), []);
      assert.deepEqual(mergeRows([{ a: 1 }], undefined), [{ a: 1 }]);
    });

    it('keys on the first column and lets the satellite win', () => {
      const merged = mergeRows(
        [{ Source: '/a', Dest: '/1' }, { Source: '/b', Dest: '/2' }],
        [{ Source: '/b', Dest: '/x' }, { Source: '/c', Dest: '/3' }],
      );
      assert.deepEqual(merged, [
        { Source: '/a', Dest: '/1' },
        { Source: '/b', Dest: '/x' },
        { Source: '/c', Dest: '/3' },
      ]);
    });
  });

  describe('mergeSheetJson', () => {
    it('returns the other side when one is missing', () => {
      assert.equal(mergeSheetJson(null, { data: [] }).data.length, 0);
      assert.deepEqual(mergeSheetJson({ x: 1 }, null), { x: 1 });
    });

    it('recomputes paging fields', () => {
      const out = mergeSheetJson(
        {
          ':type': 'sheet', total: 1, limit: 1, offset: 0, data: [{ k: 'a' }],
        },
        {
          total: 1, limit: 1, offset: 0, data: [{ k: 'b' }],
        },
      );
      assert.deepEqual(out, {
        ':type': 'sheet', total: 2, limit: 2, offset: 0, data: [{ k: 'a' }, { k: 'b' }],
      });
    });
  });

  describe('mergeChain', () => {
    it('applies nearer sites on top of distant ones, skipping nulls', () => {
      const sheet = (v) => ({ data: [{ k: 'a', v }] });
      const merged = mergeChain([sheet('near'), null, sheet('far')]);
      assert.deepEqual(merged.data, [{ k: 'a', v: 'near' }]);
    });

    it('returns null when nothing resolved', () => {
      assert.equal(mergeChain([null, null]), null);
    });
  });
});
