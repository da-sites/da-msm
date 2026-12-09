import assert from 'node:assert/strict';
import { withImageAuth } from '../../src/lib/image-auth.js';
import { env } from '../helpers.js';

const html = (init = {}) => new Response('<p>x</p>', { headers: { 'Content-Type': 'text/html' }, ...init });

describe('withImageAuth', () => {
  it('sets the content host on successful HTML', () => {
    assert.equal(withImageAuth(html(), env()).headers.get('x-html2md-img-src'), 'content.da.live');
  });

  it('follows the configured origin', () => {
    const out = withImageAuth(html(), env({ CONTENT_ORIGIN: 'https://stage-content.da.live' }));
    assert.equal(out.headers.get('x-html2md-img-src'), 'stage-content.da.live');
  });

  it('replaces a wider upstream value', () => {
    const out = withImageAuth(html({ headers: { 'Content-Type': 'text/html', 'x-html2md-img-src': '*' } }), env());
    assert.equal(out.headers.get('x-html2md-img-src'), 'content.da.live');
  });

  it('leaves non-HTML and failed responses untouched', () => {
    const json = new Response('{}', { headers: { 'Content-Type': 'application/json' } });
    assert.equal(withImageAuth(json, env()), json);
    const failed = html({ status: 401 });
    assert.equal(withImageAuth(failed, env()), failed);
  });
});
