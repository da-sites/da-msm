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
import { dom, parseDaHtml } from '../../src/content/dom.js';
import { localizeHref, localizeLinks } from '../../src/content/links.js';

const target = {
  org: 'acme',
  site: 'fx',
  locale: '/nl-nl',
  linksFrom: ['/global', '/en-nl'],
  folders: ['/nl-nl', '/en-nl', '/en-nl/promo'],
};

describe('localizeHref', () => {
  const cases = [
    ['/en-nl/ship', '/nl-nl/ship'],
    ['/en-nl', '/nl-nl'],
    ['/global/a/b?x=1#top', '/nl-nl/a/b?x=1#top'],
    ['https://main--fx--acme.aem.page/en-nl/ship', 'https://main--fx--acme.aem.page/nl-nl/ship'],
    ['https://feat-1--FX--acme.hlx.live/global/', 'https://feat-1--FX--acme.hlx.live/nl-nl/'],
    ['/en-nl/promo/x', '/en-nl/promo/x'],
    ['/nl-nl/ship', '/nl-nl/ship'],
    ['/en-nlx/ship', '/en-nlx/ship'],
    ['/other/ship', '/other/ship'],
    ['https://main--other--acme.aem.page/en-nl/x', 'https://main--other--acme.aem.page/en-nl/x'],
    ['https://main--fx--acme.aem.page.evil.example/en-nl/x', 'https://main--fx--acme.aem.page.evil.example/en-nl/x'],
    ['https://--fx--acme.aem.page/en-nl/x', 'https://--fx--acme.aem.page/en-nl/x'],
    ['https://www.example.com/en-nl/x', 'https://www.example.com/en-nl/x'],
    ['https://main--fx--acme.aem.page', 'https://main--fx--acme.aem.page'],
    ['//main--fx--acme.aem.page/en-nl/x', '//main--fx--acme.aem.page/en-nl/x'],
    ['en-nl/x', 'en-nl/x'],
    ['#top', '#top'],
    ['mailto:a@b.c', 'mailto:a@b.c'],
    ['', ''],
  ];
  for (const [href, expected] of cases) {
    it(`${href || '(empty)'} -> ${expected || '(empty)'}`, () => {
      assert.equal(localizeHref(href, target), expected);
    });
  }

  it('moves links to a root locale', () => {
    const root = { ...target, locale: '/', folders: ['/'] };
    assert.equal(localizeHref('/en-nl/ship', root), '/ship');
    assert.equal(localizeHref('/en-nl', root), '/');
  });

  it('never turns a path into a protocol-relative link', () => {
    const root = { ...target, locale: '/', folders: ['/'] };
    for (const rest of ['//evil.example/x', '/\\evil.example/x', '/\t/evil.example/x', '/\n/evil.example/x']) {
      assert.equal(localizeHref(`/en-nl${rest}`, root), `/en-nl${rest}`, rest);
    }
  });
});

describe('localizeLinks', () => {
  const run = (html, t = target) => {
    const { doc, serialize } = parseDaHtml(html, dom);
    const changed = localizeLinks(doc, t);
    return { changed, html: serialize() };
  };

  it('rewrites hrefs and link text that repeats the link', () => {
    const { changed, html } = run('<p><a href="/en-nl/a?x=1&amp;y=2"> /en-nl/a?x=1&amp;y=2 </a> '
      + '<a class="b" href="/en-nl/b" title="t">Read more</a> <a href="/other">o</a> <a name="n">n</a></p>');
    assert.equal(changed, true);
    assert.equal(
      html,
      '<p><a href="/nl-nl/a?x=1&amp;y=2"> /nl-nl/a?x=1&amp;y=2 </a> '
      + '<a class="b" href="/nl-nl/b" title="t">Read more</a> <a href="/other">o</a> <a name="n">n</a></p>',
    );
  });

  it('keeps formatted link text', () => {
    assert.equal(
      run('<a href="/en-nl/a"><strong>/en-nl/a</strong></a>').html,
      '<a href="/nl-nl/a"><strong>/en-nl/a</strong></a>',
    );
  });

  it('copies $ sequences in link text literally', () => {
    assert.equal(run('<a href="/en-nl/a$$b">/en-nl/a$$b</a>').html, '<a href="/nl-nl/a$$b">/nl-nl/a$$b</a>');
  });

  it('updates link text that repeats the link with or without the site host', () => {
    const host = 'https://main--fx--acme.aem.page';
    assert.equal(
      run(`<a href="${host}/en-nl/a?x=1#t"> /en-nl/a?x=1#t </a> <a href="/en-nl/b">${host}/en-nl/b</a>`).html,
      `<a href="${host}/nl-nl/a?x=1#t"> /nl-nl/a?x=1#t </a> <a href="/nl-nl/b">${host}/nl-nl/b</a>`,
    );
  });

  it('keeps link text with another path, query, # or host', () => {
    const host = 'https://main--fx--acme.aem.page';
    const texts = ['/en-nl/b', '/en-nl/a?x=2', '/en-nl/a#u', 'https://example.com/en-nl/a', 'en-nl/a',
      'https://release--fx--acme.aem.page/en-nl/a'];
    texts.forEach((text) => {
      assert.equal(run(`<a href="${host}/en-nl/a">${text}</a>`).html, `<a href="${host}/nl-nl/a">${text}</a>`, text);
    });
    assert.equal(
      run('<a href="/en-nl/a">https://example.com/en-nl/a</a>').html,
      '<a href="/nl-nl/a">https://example.com/en-nl/a</a>',
    );
  });

  it('leaves links in scripts, templates and the DA system metadata unchanged', () => {
    const html = '<body><main><script>const m = \'<a href="/en-nl/api">x</a>\';</script>'
      + '<template><a href="/en-nl/t">t</a></template><!-- <a href="/en-nl/c">c</a> --></main>'
      + '<div class="da-metadata"><div><div><a href="/en-nl/m">m</a></div></div></div></body>';
    assert.deepEqual(run(html), { changed: false, html });
  });

  it('reports no change when no link moves', () => {
    assert.equal(run('<a href="/other">x</a>').changed, false);
  });

  it('does nothing without links-from folders', () => {
    const html = '<a href="/en-nl/a">x</a>';
    assert.deepEqual(run(html, { ...target, linksFrom: [] }), { changed: false, html });
  });
});
