import assert from 'node:assert/strict';
import { MAX_INHERITANCE_DEPTH, getAncestorChain } from '../../src/inheritance/chain.js';

describe('getAncestorChain', () => {
  it('returns an empty chain for a site without a base', () => {
    assert.deepEqual(getAncestorChain(new Map(), 'a'), []);
  });

  it('walks multiple levels nearest first', () => {
    const mapping = new Map([['store', 'country'], ['country', 'global']]);
    assert.deepEqual(getAncestorChain(mapping, 'store'), ['country', 'global']);
  });

  it('stops on a cycle', () => {
    const mapping = new Map([['a', 'b'], ['b', 'a']]);
    assert.deepEqual(getAncestorChain(mapping, 'a'), ['b', 'a']);
  });

  it('stops on a self reference', () => {
    assert.deepEqual(getAncestorChain(new Map([['a', 'a']]), 'a'), ['a']);
  });

  it('caps the depth', () => {
    const mapping = new Map();
    for (let i = 0; i < 20; i += 1) mapping.set(`s${i}`, `s${i + 1}`);
    assert.equal(getAncestorChain(mapping, 's0').length, MAX_INHERITANCE_DEPTH);
  });
});
