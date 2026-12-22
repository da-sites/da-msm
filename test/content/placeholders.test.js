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
/* eslint-disable no-script-url */
import assert from 'node:assert/strict';
import sinon from 'sinon';
import { dom, parseDaHtml } from '../../src/content/dom.js';
import {
  hasTokens, loadPlaceholders, mayHaveTokens, replaceInDocument, replaceInJson,
} from '../../src/content/placeholders.js';
import {
  content, createTestContext, setup, teardown,
} from '../utils.js';

const values = (obj) => new Map(Object.entries(obj));
const doc = (main) => `<body><header></header><main>${main}</main><footer></footer></body>`;
const expand = (html, vals) => {
  const { doc: parsed, serialize } = parseDaHtml(html, dom);
  const changed = replaceInDocument(parsed, values(vals), dom);
  return { changed, html: serialize() };
};
const parse = (html) => parseDaHtml(html, dom).doc;
const errorOf = (fn) => {
  try {
    fn();
  } catch (e) {
    assert.equal(e.statusCode, 422);
    return e.message;
  }
  return undefined;
};

describe('placeholders - detection', () => {
  it('finds tokens, encoded tokens and tokens split by formatting', () => {
    assert.equal(hasTokens('<p>{{ country }}</p>'), true);
    assert.equal(hasTokens('<p>{{ not a key }}</p>'), false);
    assert.equal(mayHaveTokens('<a href="/%7B%7Bx%7D%7D">', false), true);
    assert.equal(mayHaveTokens('<p>{{<em>x</em>}}</p>', false), true);
    assert.equal(mayHaveTokens('{"a":"%7B%7Bx%7D%7D"}', true), false);
    assert.equal(mayHaveTokens('', false), false);
  });
});

describe('placeholders - HTML', () => {
  it('replaces only the token in surrounding text and keeps the page shape', () => {
    const { changed, html } = expand(doc('<h1>Paginatitel | Brand {{country}}</h1>'), { country: 'Nederland' });
    assert.equal(changed, true);
    assert.ok(html.startsWith('<body>'));
    assert.equal(parse(html).querySelector('h1').textContent, 'Paginatitel | Brand Nederland');
  });

  it('keeps full documents and fragments in their shape', () => {
    const full = expand('<!DOCTYPE html><html><head></head><body><p>{{c}}</p></body></html>', { c: 'X' }).html;
    assert.equal(full, '<!DOCTYPE html>\n<html><head></head><body><p>X</p></body></html>');
    assert.equal(expand('<p>{{c}}</p>', { c: 'X' }).html, '<p>X</p>');
    assert.equal(expand('<html><body><p>{{c}}</p></body></html>', { c: 'X' }).html, '<html><head></head><body><p>X</p></body></html>');
  });

  it('keeps unrelated attribute values and serializes the same way twice', () => {
    const html = '<body><img alt="&amp;copy; a &amp; b" title="say &quot;hi&quot;" src="/i.png?a=1&amp;b=2">'
      + '<a href="/x?a=1&amp;b=&quot;2&quot;" title="{{c}}">t &amp; u &lt;v&gt;</a>'
      + '<template><a href="/x?q=&amp;copy;">{{c}}</a></template></body>';
    const { doc: parsed, serialize } = parseDaHtml(html, dom);
    replaceInDocument(parsed, values({ c: 'X' }), dom);
    const expected = html.replace('{{c}}', 'X');
    assert.equal(serialize(), expected);
    assert.equal(serialize(), expected);
  });

  it('reads the page shape from its start, not from tags in scripts or comments', () => {
    const body = '<body><p>{{c}}</p><script>const s = "<html>";</script><!-- <html> --></body>';
    assert.equal(expand(body, { c: 'X' }).html, '<body><p>X</p><script>const s = "<html>";</script><!-- <html> --></body>');
    const fragment = '<p>{{c}}</p><script>const s = "<body>";</script>';
    assert.equal(expand(fragment, { c: 'X' }).html, '<p>X</p><script>const s = "<body>";</script>');
  });

  it('resolves text, metadata, alt, title and link segments', () => {
    const vals = { country: 'Côte d\'Ivoire', countryCode: 'en-ci' };
    const html = doc(`
      <div class="metadata"><div><div>title</div><div>Brand {{ country }}</div></div>
      <div><div>canonical</div><div>/shipping/{{countryCode}}</div></div></div>
      <p><a href="https://www.brand.example/shipping/{{countryCode}}/x.html?c={{countryCode}}#{{countryCode}}" title="{{country}}">Help</a></p>
      <img src="/img/{{countryCode}}.png" alt="{{country}} map">`);
    const out = parse(expand(html, vals).html);
    const metaCells = out.querySelectorAll('.metadata > div > div:last-child');
    assert.equal(metaCells[0].textContent, 'Brand Côte d\'Ivoire');
    assert.equal(metaCells[1].textContent, '/shipping/en-ci');
    const link = out.querySelector('a');
    assert.equal(link.getAttribute('href'), 'https://www.brand.example/shipping/en-ci/x.html?c=en-ci#en-ci');
    assert.equal(link.getAttribute('title'), 'Côte d\'Ivoire');
    assert.equal(out.querySelector('img').getAttribute('src'), '/img/en-ci.png');
    assert.equal(out.querySelector('img').getAttribute('alt'), 'Côte d\'Ivoire map');
  });

  it('leaves tokens in unsupported places unchanged', () => {
    const html = doc(`
      <p aria-label="{{country}}" data-x="{{country}}" style="--c: {{code}}" onclick="{{code}}" title="{{country}}">x</p>
      <picture><source srcset="/img/{{code}}.webp 1x" src="/s/{{code}}"></picture>
      <link href="/l/{{code}}"><iframe src="/f/{{code}}"></iframe>
      <script>var c = '{{country}}';</script>
      <template><p>{{country}}</p></template>
      <textarea>{{country}}</textarea><title>{{country}}</title>`);
    const { changed, html: out } = expand(html, { country: 'Tonga', code: 'to' });
    assert.equal(changed, false);
    const result = parse(out);
    const p = result.querySelector('main > p');
    ['aria-label', 'data-x', 'title'].forEach((name) => assert.equal(p.getAttribute(name), '{{country}}'));
    assert.equal(p.getAttribute('style'), '--c: {{code}}');
    assert.equal(p.getAttribute('onclick'), '{{code}}');
    assert.equal(result.querySelector('source').getAttribute('srcset'), '/img/{{code}}.webp 1x');
    assert.equal(result.querySelector('source').getAttribute('src'), '/s/{{code}}');
    assert.equal(result.querySelector('link').getAttribute('href'), '/l/{{code}}');
    assert.equal(result.querySelector('iframe').getAttribute('src'), '/f/{{code}}');
    assert.ok(result.querySelector('script').textContent.includes('{{country}}'));
    assert.equal(result.querySelector('textarea').textContent, '{{country}}');
    assert.equal(result.querySelector('main title').textContent, '{{country}}');
  });

  it('keeps allowed punctuation literal', () => {
    const v = 'Côte d\'Ivoire, St. Kitts-Nevis 2';
    const a = parse(expand(doc('<p><a href="/x" title="{{v}}">{{v}}</a></p>'), { v }).html).querySelector('a');
    assert.equal(a.textContent, v);
    assert.equal(a.getAttribute('title'), v);
  });

  it('resolves links whose braces were URL-encoded', () => {
    const html = doc(`<a href="https://www.brand.example/tracking/%7B%7BcountryCode%7D%7D/t.html">a</a>
      <a href="/x/%7b%7b%20countryCode%20%7d%7d?q=%7B">b</a><a href="/y/%7Bnot%7D">c</a>`);
    const [a, b, c] = parse(expand(html, { countryCode: 'en-to' }).html).querySelectorAll('a');
    assert.equal(a.getAttribute('href'), 'https://www.brand.example/tracking/en-to/t.html');
    assert.equal(b.getAttribute('href'), '/x/en-to?q=%7B');
    assert.equal(c.getAttribute('href'), '/y/%7Bnot%7D');
  });

  it('applies link rules to URL-looking text', () => {
    const ok = expand(doc('<p>https://www.brand.example/{{ code }}/x.html</p><p>/shipping/{{code}}</p><p>Visit {{c}}</p><p>/x/{{u}}</p>'), { code: 'en-to', c: 'Côte d\'Ivoire', u: 'en_US' });
    const ps = [...parse(ok.html).querySelectorAll('p')].map((el) => el.textContent);
    assert.deepEqual(ps, ['https://www.brand.example/en-to/x.html', '/shipping/en-to', 'Visit Côte d\'Ivoire', '/x/en_US']);
    assert.ok(errorOf(() => expand(doc('<p>/shipping/{{c}}</p>'), { c: 'Côte d\'Ivoire' })).includes('in a link may only contain'));
    assert.ok(errorOf(() => expand(doc('<p>https://{{c}}.brand.example/x</p>'), { c: 'to' })).includes('must come after'));
  });

  it('leaves DA system metadata untouched', () => {
    const meta = '<div class="da-metadata"><div><div>note</div><div>{{country}}</div></div></div>';
    const out = parse(expand(`<body><main><p>{{country}}</p></main>${meta}</body>`, { country: 'Tonga' }).html);
    assert.equal(out.querySelector('main p').textContent, 'Tonga');
    assert.ok(out.querySelector('.da-metadata').textContent.includes('{{country}}'));
  });

  it('reports missing values, unsafe link use and split tokens', () => {
    const run = (main, vals = {}) => errorOf(() => expand(doc(main), vals));
    assert.ok(run('<h1>{{country}}</h1>').includes('missing value for {{country}} (text in <h1>)'));
    assert.ok(run('<a href="/x/{{nope}}">x</a>').includes('missing value for {{nope}} (href on <a>)'));
    assert.ok(run('<div><div class="hero"><div><p>{{country}}</p></div></div></div>').includes('(text in <p> in hero block)'));
    assert.ok(run('<a href="{{u}}">x</a>', { u: 'to' }).includes('{{u}} must come after the start of a link'));
    assert.ok(run('<a href=" {{u}}/x">x</a>', { u: 'to' }).includes('{{u}} must come after the start of a link'));
    assert.ok(run('<a href="https://{{u}}.brand.example/x">x</a>', { u: 'to' }).includes('{{u}} must come after'));
    assert.ok(run('<a href="https://brand.example{{u}}">x</a>', { u: 'to' }).includes('{{u}} must come after'));
    assert.ok(run('<a href="mailto:{{u}}@brand.example">x</a>', { u: 'to' }).includes('{{u}} must come after'));
    assert.ok(run('<a href="//{{u}}.brand.example/x">x</a>', { u: 'to' }).includes('{{u}} must come after'));
    assert.ok(run('<a href="javascript:{{u}}">x</a>', { u: 'to' }).includes('{{u}} must come after'));
    assert.equal(run('<a href="//brand.example/{{u}}">x</a>', { u: 'to' }), undefined);
    assert.equal(run('<a href="https://brand.example/{{u}}">x</a>', { u: 'to' }), undefined);
    assert.ok(run('<a href="/x/{{u}}">x</a>', { u: 'Côte d\'Ivoire' }).includes('{{u}} in a link may only contain'));
    assert.ok(run('<img src="/x/{{u}}.png">', { u: 'a.b' }).includes('{{u}} in a link may only contain'));
    assert.ok(run('<p>{{<strong>country</strong>}}</p>', { country: 'Tonga' }).includes('split by formatting (<p>)'));
    assert.ok(run('<ul><li>a {{coun<em>try</em>}} b</li></ul>', { country: 'Tonga' }).includes('split by formatting (<li>)'));
    assert.ok(run('<span>{{coun<em>try</em>}}</span>', { country: 'Tonga' }).includes('split by formatting'));
    assert.equal(run('<p>Price {{ 1 }} and a lone }} brace</p>'), undefined);
  });

  it('reports no change for a page without placeholders', () => {
    assert.equal(expand(doc('<p>plain</p>'), {}).changed, false);
  });
});

describe('placeholders - JSON', () => {
  const sheet = (rows) => ({
    total: rows.length, offset: 0, limit: rows.length, data: rows,
  });

  it('replaces string cells across tabs and preserves types and bookkeeping', () => {
    const json = {
      ':names': ['a', 'b'],
      ':type': 'multi-sheet',
      a: sheet([{
        title: 'Brand {{country}}', n: 1, ok: true, empty: null,
      }]),
      b: sheet([{ path: '/x/{{code}}', q: 'say "{{country}}"' }]),
    };
    const out = JSON.parse(replaceInJson(JSON.stringify(json), values({ country: 'Côte d\'Ivoire', code: 'en-ci' })));
    assert.deepEqual(out[':names'], ['a', 'b']);
    assert.equal(out.a.total, 1);
    assert.deepEqual(out.a.data[0], {
      title: 'Brand Côte d\'Ivoire', n: 1, ok: true, empty: null,
    });
    assert.deepEqual(out.b.data[0], { path: '/x/en-ci', q: 'say "Côte d\'Ivoire"' });
  });

  it('reports missing values and link rules with their location', () => {
    const missing = JSON.stringify({ ':names': ['a'], a: sheet([{ title: '{{nope}}' }]) });
    assert.ok(errorOf(() => replaceInJson(missing, values({}))).includes('a.data[0].title'));
    const link = JSON.stringify({ ':names': ['a'], a: sheet([{ url: '/x/{{country}}' }]) });
    const message = errorOf(() => replaceInJson(link, values({ country: 'Côte d\'Ivoire' })));
    assert.ok(message.includes('in a link may only contain') && message.includes('a.data[0].url'));
  });

  it('returns null for invalid JSON or JSON without placeholders', () => {
    assert.equal(replaceInJson('{{country}', values({})), null);
    assert.equal(replaceInJson('{"a":"x"}', values({})), null);
  });
});

describe('loadPlaceholders', () => {
  beforeEach(setup);
  afterEach(teardown);

  const PATH = '/nl-nl/placeholders.json';
  const load = (required) => {
    const { context } = createTestContext();
    return loadPlaceholders(context, { org: 'acme', site: 'sat' }, PATH, new Headers(), required);
  };
  const reply = (body, status = 200) => content().get(`/acme/sat${PATH}`).reply(status, body);
  const sheet = (rows, extra = {}) => ({
    total: rows.length, offset: 0, limit: rows.length, data: rows, ...extra,
  });

  it('reads key/value and Key/Text rows and skips blank rows', async () => {
    reply(sheet([{ key: 'a', value: 'b' }, { Key: 'c', Text: 'd' }, { key: '', value: '' }]));
    assert.deepEqual([...await load()], [['a', 'b'], ['c', 'd']]);
  });

  it('reads the first sheet of a multi-sheet workbook', async () => {
    reply({ ':type': 'multi-sheet', ':names': ['one', 'two'], one: sheet([{ key: 'a', value: 'b' }]) });
    assert.deepEqual([...await load()], [['a', 'b']]);
  });

  it('accepts any non-empty text', async () => {
    const ok = [
      'Côte d\'Ivoire', 'Nederland', 'São Tomé', 'Ελλάδα', '日本', 'Saint-Martin, Fr.', 'Zone 3', 'en_US',
      'Search for another country/territory', 'https://www.brand.example/x?a=1&b=2#top', '50% off!',
      'a "quoted" <b>bold</b> & {{not}} }', 'line\nbreak\ttab', 'x'.repeat(5000),
    ];
    reply(sheet(ok.map((value, i) => ({ key: `k${i}`, value }))));
    assert.deepEqual([...(await load()).values()], ok);
  });

  it('returns null when the sheet is missing, and fails if it is required', async () => {
    reply('', 404);
    assert.equal(await load(), null);
    reply('', 404);
    await assert.rejects(load(true), (e) => e.statusCode === 422 && e.message === `placeholders sheet ${PATH} not found`);
  });

  const use = (vals, key = 'a') => errorOf(
    () => replaceInDocument(parse(doc(`<p>{{${key}}}</p>`)), vals, dom),
  );

  for (const [name, body, message] of [
    ['an incomplete sheet', sheet([{ key: 'a', value: 'x' }], { total: 5 }), 'incomplete'],
    ['a sheet without rows', { rows: [] }, 'not a valid sheet'],
    ['invalid JSON', 'nope', 'not a valid sheet'],
  ]) {
    it(`fails with 422 on ${name}`, async () => {
      reply(body);
      await assert.rejects(load(), (e) => e.statusCode === 422 && e.message.includes(message));
    });
  }

  for (const [name, rows, message] of [
    ['a duplicate key', [{ key: 'a', value: '1' }, { key: ' a ', value: '2' }], `${PATH} row 2 duplicates key "a"`],
    ['a missing value', [{ key: 'a' }], `${PATH} row 1 has no value for "a"`],
    ['an empty value', [{ key: 'a', value: '' }], `${PATH} row 1 has no value for "a"`],
    ['a non-text value', [{ key: 'a', value: 3 }], `${PATH} row 1 value for "a" must be text`],
  ]) {
    it(`fails pages that use a key with ${name}`, async () => {
      reply(sheet(rows));
      assert.equal(use(await load()), `placeholders: ${message} (text in <p>)`);
    });
  }

  it('trims spaces around keys', async () => {
    reply(sheet([{ key: 'country ', value: 'Nederland' }, { Key: ' cc', Text: 'nl' }]));
    assert.deepEqual([...await load()], [['country', 'Nederland'], ['cc', 'nl']]);
  });

  it('skips rows without a usable key', async () => {
    reply(sheet([null, { key: '1a', value: 'x' }, { value: 'x' }, { key: ' ', value: 'x' }]));
    assert.equal((await load()).size, 0);
  });

  it('ignores rows that break a rule unless a page uses their key', async () => {
    reply(sheet([
      { Key: 'geo-title', Text: 'Search for another country/territory' },
      { Key: 'geo-count', Text: 3 },
      { Key: 'country', Text: 'Nederland' },
    ]));
    const vals = await load();
    const rowMessage = `${PATH} row 2 value for "geo-count" must be text`;
    assert.equal(expand(doc('<p>{{country}}</p>'), Object.fromEntries(vals)).html, doc('<p>Nederland</p>'));
    assert.ok(use(vals, 'geo-count').includes(rowMessage));
    const link = errorOf(() => replaceInDocument(parse(doc('<a href="/x/{{geo-count}}">x</a>')), vals, dom));
    assert.ok(link.includes(rowMessage) && link.includes('href on <a>'), link);
    assert.equal(replaceInJson('{"data":[{"a":"{{country}}"}]}', vals), '{"data":[{"a":"Nederland"}]}');
    const json = errorOf(() => replaceInJson('{"data":[{"a":"{{geo-count}}"}]}', vals));
    assert.ok(json.includes(rowMessage) && json.includes('data[0].a'), json);
  });

  it('fills in any loaded text literally, but only URL segments in links', async () => {
    const text = 'a "b" & <i>c</i>\n{{d}}';
    const long = 'x'.repeat(5000);
    reply(sheet([
      { key: 'locale', value: 'en_US' },
      { key: 'text', value: text },
      { key: 'long', value: long },
      { key: 'url', value: 'https://a.example/b?c#d' },
    ]));
    const vals = await load();
    const page = doc('<p>{{text}}</p><p>{{long}}</p><a href="/x/{{locale}}/y" title="{{text}}">{{url}}</a>'
      + '<img src="/i/{{locale}}.png" alt="{{text}}"><p>/shop/{{locale}}</p>');
    const { html } = expand(page, Object.fromEntries(vals));
    assert.ok(html.includes('title="a &quot;b&quot; &amp; <i>c</i>\n{{d}}"'), html);
    assert.ok(html.includes('&lt;i&gt;c&lt;/i&gt;'), html);
    const out = parse(html);
    assert.deepEqual([...out.querySelectorAll('p')].map((el) => el.textContent), [text, long, '/shop/en_US']);
    assert.equal(out.querySelectorAll('i').length, 0);
    assert.equal(out.querySelector('a').getAttribute('href'), '/x/en_US/y');
    assert.equal(out.querySelector('a').getAttribute('title'), text);
    assert.equal(out.querySelector('a').textContent, 'https://a.example/b?c#d');
    assert.equal(out.querySelector('img').getAttribute('src'), '/i/en_US.png');
    assert.equal(out.querySelector('img').getAttribute('alt'), text);
    const json = replaceInJson(JSON.stringify({ data: [{ a: '{{text}}', b: '/x/{{locale}}' }] }), vals);
    assert.deepEqual(JSON.parse(json), { data: [{ a: text, b: '/x/en_US' }] });
    for (const main of ['<a href="/x/{{text}}">x</a>', '<img src="/x/{{url}}">', '<p>/x/{{text}}</p>']) {
      assert.ok(errorOf(() => replaceInDocument(parse(doc(main)), vals, dom))
        .includes('in a link may only contain A-Z, a-z, 0-9, _ and -'), main);
    }
  });

  for (const [name, replyWith] of [
    ['an error status', (scope) => scope.reply(500)],
    ['a network error', (scope) => scope.replyWithError('down')],
  ]) {
    it(`fails with 424 on ${name}`, async () => {
      replyWith(content().get(`/acme/sat${PATH}`));
      await assert.rejects(load(), (e) => e.statusCode === 424 && e.message.includes(PATH));
    });
  }

  it('fails with 424 when the sheet body cannot be read', async () => {
    const body = new ReadableStream({
      start(controller) {
        controller.error(new Error('reset'));
      },
    });
    const stub = sinon.stub(globalThis, 'fetch').resolves(new Response(body));
    try {
      await assert.rejects(load(), (e) => e.statusCode === 424 && e.message.includes('(body)'));
    } finally {
      stub.restore();
    }
  });
});
