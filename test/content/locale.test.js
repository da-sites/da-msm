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
import { findLocale } from '../../src/content/locale.js';

const rows = [
  { site: 'fx', locale: '/eu' },
  { site: 'fx', locale: 'eu/nl-nl/', 'links-from': '/global, /eu, , /, eu/nl-nl' },
  { site: 'fx', locale: '/en-nl', placeholders: '/shared/nl.json' },
  { site: 'other', locale: '/nl-nl' },
  { site: 'fx', locale: ' ' },
  { site: 'fx' },
  null,
];

describe('findLocale', () => {
  it('picks the longest whole-folder match for the site', () => {
    const match = findLocale(rows, 'fx', '/eu/nl-nl/page');
    assert.equal(match.locale, '/eu/nl-nl');
    assert.equal(match.placeholders, '/eu/nl-nl/placeholders.json');
    assert.deepEqual(match.linksFrom, ['/global', '/eu']);
    assert.deepEqual(match.folders, ['/eu', '/eu/nl-nl', '/en-nl']);
  });

  it('matches the folder itself but not a folder with the same prefix', () => {
    assert.equal(findLocale(rows, 'fx', '/en-nl').locale, '/en-nl');
    assert.equal(findLocale(rows, 'fx', '/en-nlx/page'), null);
  });

  it('uses a configured placeholders path and requires it', () => {
    const match = findLocale(rows, 'fx', '/en-nl/a');
    assert.equal(match.placeholders, '/shared/nl.json');
    assert.equal(match.placeholdersRequired, true);
    assert.equal(findLocale(rows, 'fx', '/eu/nl-nl/a').placeholdersRequired, false);
    const dotted = [{ site: 's', locale: '/l', placeholders: '/shared/placeholders.nl-nl.json' }];
    assert.equal(findLocale(dotted, 's', '/l/p').placeholders, '/shared/placeholders.nl-nl.json');
  });

  it('rejects a placeholders path that is not a plain sheet path', () => {
    for (const placeholders of ['https://evil.example/x.json', '/../x.json', '/a/..json', '/.da/x.json', '/a/x', '//x.json', '/x.json?a=1']) {
      const match = findLocale([{ site: 's', locale: '/l', placeholders }], 's', '/l/p');
      assert.equal(match.placeholders, null, placeholders);
    }
  });

  it('supports a root locale', () => {
    const match = findLocale([{ site: 's', locale: '/' }], 's', '/page');
    assert.equal(match.locale, '/');
    assert.equal(match.placeholders, '/placeholders.json');
    assert.deepEqual(match.linksFrom, []);
  });

  it('returns null without a matching row', () => {
    assert.equal(findLocale(rows, 'nope', '/eu/page'), null);
    assert.equal(findLocale(undefined, 'fx', '/eu'), null);
  });
});
