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
    for (const rest of ['//evil.example/x', '/\\evil.example/x', '/&#47;evil.example/x', '/&#92;evil.example/x', '/\t/evil.example/x', '/\n/evil.example/x']) {
      assert.equal(localizeHref(`/en-nl${rest}`, root), `/en-nl${rest}`, rest);
    }
  });
});

describe('localizeLinks', () => {
  it('rewrites hrefs and link text that repeats the link', () => {
    const html = '<p><a href="/en-nl/a?x=1&amp;y=2">/en-nl/a?x=1&amp;y=2</a> '
      + '<a class="b" href="/en-nl/b" title="t">Read more</a> <a href="/other">o</a> <a name="n">n</a></p>';
    assert.equal(
      localizeLinks(html, target),
      '<p><a href="/nl-nl/a?x=1&amp;y=2">/nl-nl/a?x=1&amp;y=2</a> '
      + '<a class="b" href="/nl-nl/b" title="t">Read more</a> <a href="/other">o</a> <a name="n">n</a></p>',
    );
  });

  it('keeps formatted link text', () => {
    assert.equal(
      localizeLinks('<a href="/en-nl/a"><strong>/en-nl/a</strong></a>', target),
      '<a href="/nl-nl/a"><strong>/en-nl/a</strong></a>',
    );
  });

  it('leaves scripts, templates, comments and other tags unchanged', () => {
    const html = '<script>const m = \'<a href="/en-nl/api">x</a>\';</script>'
      + '<template><a href="/en-nl/t">/en-nl/t</a></template><!-- <a href="/en-nl/c">c</a> -->'
      + '<abbr title="x" href="/en-nl/x">x</abbr><a href="">e</a><A HREF="/en-nl/u">/en-nl/u</A >';
    assert.equal(
      localizeLinks(html, target),
      '<script>const m = \'<a href="/en-nl/api">x</a>\';</script>'
      + '<template><a href="/en-nl/t">/en-nl/t</a></template><!-- <a href="/en-nl/c">c</a> -->'
      + '<abbr title="x" href="/en-nl/x">x</abbr><a href="">e</a><A HREF="/nl-nl/u">/nl-nl/u</A >',
    );
  });

  it('keeps text that is not directly closed by the link', () => {
    assert.equal(localizeLinks('<a href="/en-nl/a">/en-nl/a', target), '<a href="/nl-nl/a">/en-nl/a');
  });

  it('copies $ sequences in link text literally', () => {
    assert.equal(
      localizeLinks('<a href="/en-nl/a$$b$&amp;">/en-nl/a$$b$&amp;</a>', target),
      '<a href="/nl-nl/a$$b$&amp;">/nl-nl/a$$b$&amp;</a>',
    );
  });

  it('keeps entities in the rest of the link as they are', () => {
    assert.equal(
      localizeLinks('<a href="/en-nl/s?q=&quot;p&quot;&amp;n=&#39;1&#39;"> /en-nl/s?q=&quot;p&quot;&amp;n=&#39;1&#39; </a>', target),
      '<a href="/nl-nl/s?q=&quot;p&quot;&amp;n=&#39;1&#39;"> /nl-nl/s?q=&quot;p&quot;&amp;n=&#39;1&#39; </a>',
    );
  });

  it('does nothing without links-from folders', () => {
    const html = '<a href="/en-nl/a">x</a>';
    assert.equal(localizeLinks(html, { ...target, linksFrom: [] }), html);
  });
});
