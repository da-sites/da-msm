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
  loadPlaceholders, replaceInHtml, replaceInJson,
} from '../../src/content/placeholders.js';
import {
  content, createTestContext, setup, teardown,
} from '../utils.js';

const nl = new Map(Object.entries({
  country: 'Nederland', cc: 'nl-nl', brand: 'Brand & <Co> "NL"', empty: '',
}));

describe('replaceInHtml', () => {
  it('replaces placeholders wherever they are, escaping values', () => {
    const html = '<h1 class="{{cc}}">Ship to {{ country }}</h1>'
      + '<img src="/media/{{cc}}.png" alt="Map of {{country}}" title="{{brand}}">'
      + '<a href="https://main--fx--acme.aem.page/{{cc}}/ship?c=%7B%7Bcc%7D%7D&amp;d=%7B%7B%20cc%20%7D%7D">{{brand}}</a>'
      + '<p>a{{empty}}b</p><p>{{\ncc\n}} /%7b%7bcc%7d%7d</p>';
    assert.deepEqual(replaceInHtml(html, nl), {
      content: '<h1 class="nl-nl">Ship to Nederland</h1>'
        + '<img src="/media/nl-nl.png" alt="Map of Nederland" title="Brand &amp; &lt;Co&gt; &quot;NL&quot;">'
        + '<a href="https://main--fx--acme.aem.page/nl-nl/ship?c=nl-nl&amp;d=nl-nl">Brand &amp; &lt;Co&gt; &quot;NL&quot;</a>'
        + '<p>ab</p><p>nl-nl /nl-nl</p>',
      unresolved: 0,
    });
  });

  it('leaves unknown keys and partial braces unchanged and counts unknown keys', () => {
    const html = '<p>{{missing}} {{country}} {{ 1bad }} {{country</p><a href="/%7B%7Bnope%7D%7D">x</a>';
    assert.deepEqual(replaceInHtml(html, nl), {
      content: '<p>{{missing}} Nederland {{ 1bad }} {{country</p><a href="/%7B%7Bnope%7D%7D">x</a>',
      unresolved: 2,
    });
  });

  it('does not expand placeholders inside values', () => {
    const values = new Map([['a', '{{b}}'], ['b', 'x']]);
    assert.equal(replaceInHtml('<p>{{a}}</p>', values).content, '<p>{{b}}</p>');
  });

  it('counts every unresolved token', () => {
    const html = `<p>/${'{{x}}'.repeat(5000)} text</p>`;
    assert.equal(replaceInHtml(html, nl).unresolved, 5000);
  });
});

describe('replaceInJson', () => {
  it('replaces string values without escaping and keeps keys, numbers and : properties', () => {
    const json = {
      ':type': 'sheet',
      ':note': '{{country}}',
      total: 1,
      data: [{
        '{{country}}': 'Ship to {{brand}} {{nope}}', url: '/{{cc}}/x', n: 2, b: null,
      }],
    };
    const { content: out, unresolved } = replaceInJson(JSON.stringify(json), nl);
    assert.deepEqual(JSON.parse(out), {
      ':type': 'sheet',
      ':note': '{{country}}',
      total: 1,
      data: [{
        '{{country}}': 'Ship to Brand & <Co> "NL" {{nope}}', url: '/nl-nl/x', n: 2, b: null,
      }],
    });
    assert.equal(unresolved, 1);
  });

  it('returns null for invalid JSON', () => {
    assert.equal(replaceInJson('{{country}', nl), null);
  });
});

describe('loadPlaceholders', () => {
  beforeEach(setup);
  afterEach(teardown);

  const load = (sites) => {
    const { context } = createTestContext();
    return loadPlaceholders(context, { org: 'acme' }, sites, '/nl-nl/placeholders.json', new Headers());
  };

  it('merges the chain with the nearest site winning', async () => {
    content()
      .get('/acme/sat/nl-nl/placeholders.json')
      .reply(200, {
        data: [{ Key: 'country', Text: 'Nederland' }, { Key: 'bad', Text: '<b>' }, null, { key: 'blank' }],
      })
      .get('/acme/base/nl-nl/placeholders.json')
      .reply(200, {
        ':type': 'multi-sheet',
        ':names': ['data'],
        data: {
          data: [
            { key: 'country', value: 'Netherlands' },
            { key: 'cc', value: 'nl-nl' },
            { key: 'bad', value: 'ok' },
            { key: 'gone', value: '<x>' },
            { key: 'Not a key', value: 'x' },
            { key: '', value: 'x' },
            { key: 'num', value: 3 },
          ],
        },
      })
      .get('/acme/top/nl-nl/placeholders.json')
      .reply(404);
    const values = await load(['sat', 'base', 'top']);
    assert.deepEqual([...values], [
      ['country', 'Nederland'], ['cc', 'nl-nl'], ['bad', '<b>'], ['gone', '<x>'],
      ['Not a key', 'x'], ['num', '3'], ['blank', ''],
    ]);
  });

  it('returns no values when no site has the sheet', async () => {
    content().get('/acme/sat/nl-nl/placeholders.json').reply(404);
    const values = await load(['sat']);
    assert.equal(values.size, 0);
  });

  it('fails with 422 when a configured sheet is in no site', async () => {
    content()
      .get('/acme/sat/nl-nl/placeholders.json').reply(404)
      .get('/acme/base/nl-nl/placeholders.json')
      .reply(404);
    const { context } = createTestContext();
    await assert.rejects(
      loadPlaceholders(context, { org: 'acme' }, ['sat', 'base'], '/nl-nl/placeholders.json', new Headers(), true),
      (e) => e.statusCode === 422 && e.message === 'placeholders sheet /nl-nl/placeholders.json not found',
    );
  });

  it('accepts a configured sheet found in an ancestor', async () => {
    content()
      .get('/acme/sat/nl-nl/placeholders.json').reply(404)
      .get('/acme/base/nl-nl/placeholders.json')
      .reply(200, { data: [{ key: 'x', value: 'y' }] });
    const { context } = createTestContext();
    const values = await loadPlaceholders(context, { org: 'acme' }, ['sat', 'base'], '/nl-nl/placeholders.json', new Headers(), true);
    assert.equal(values.get('x'), 'y');
  });

  it('accepts a sheet without rows', async () => {
    content().get('/acme/sat/nl-nl/placeholders.json').reply(200, { data: [] });
    assert.equal((await load(['sat'])).size, 0);
  });

  for (const [name, reply] of [
    ['an error status', (scope) => scope.reply(500)],
    ['a network error', (scope) => scope.replyWithError('down')],
    ['invalid JSON', (scope) => scope.reply(200, 'nope')],
    ['JSON null', (scope) => scope.reply(200, 'null', { 'Content-Type': 'application/json' })],
    ['a sheet without a data array', (scope) => scope.reply(200, { data: {} })],
    ['a multi-sheet without names', (scope) => scope.reply(200, { ':type': 'multi-sheet' })],
  ]) {
    it(`fails with 502 on ${name}`, async () => {
      reply(content().get('/acme/sat/nl-nl/placeholders.json'));
      await assert.rejects(
        load(['sat']),
        (e) => e.statusCode === 502 && e.message.includes('/acme/sat/nl-nl/placeholders.json'),
      );
    });
  }

  it('names the status of a failed load', async () => {
    content().get('/acme/sat/nl-nl/placeholders.json').reply(503);
    await assert.rejects(load(['sat']), (e) => e.message.endsWith('(503)'));
  });

  it('names a network error', async () => {
    content().get('/acme/sat/nl-nl/placeholders.json').replyWithError('down');
    await assert.rejects(load(['sat']), (e) => e.message.endsWith('(network error)'));
  });
});
