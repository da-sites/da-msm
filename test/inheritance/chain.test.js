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
import { getAncestorChain } from '../../src/inheritance/chain.js';

describe('getAncestorChain', () => {
  it('returns an empty chain for a site without a base', () => {
    assert.deepEqual(getAncestorChain(new Map(), 'a', 6), []);
  });

  it('walks multiple levels nearest first', () => {
    const mapping = new Map([['store', 'country'], ['country', 'global']]);
    assert.deepEqual(getAncestorChain(mapping, 'store', 6), ['country', 'global']);
  });

  it('stops on a cycle', () => {
    const mapping = new Map([['a', 'b'], ['b', 'a']]);
    assert.deepEqual(getAncestorChain(mapping, 'a', 6), ['b', 'a']);
  });

  it('stops on a self reference', () => {
    assert.deepEqual(getAncestorChain(new Map([['a', 'a']]), 'a', 6), ['a']);
  });

  it('caps the depth', () => {
    const mapping = new Map();
    for (let i = 0; i < 20; i += 1) {
      mapping.set(`s${i}`, `s${i + 1}`);
    }
    assert.equal(getAncestorChain(mapping, 's0', 3).length, 3);
  });
});
