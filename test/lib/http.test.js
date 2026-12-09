import assert from 'node:assert/strict';
import {
  copyHeaders, errorResponse, fetchJson, isHtml, notFound, withHeaders,
} from '../../src/lib/http.js';
import { restoreGlobals, stubFetch } from '../helpers.js';

describe('http helpers', () => {
  afterEach(restoreGlobals);

  it('copyHeaders copies every header', () => {
    const req = new Request('https://x.example', { headers: { a: '1', authorization: 'Bearer t' } });
    const copy = copyHeaders(req);
    assert.equal(copy.get('a'), '1');
    assert.equal(copy.get('authorization'), 'Bearer t');
    assert.notEqual(copy, req.headers);
  });

  it('withHeaders keeps status and body', async () => {
    const res = withHeaders(new Response('hi', { status: 201, headers: { a: '1' } }), (h) => h.set('b', '2'));
    assert.equal(res.status, 201);
    assert.equal(res.headers.get('a'), '1');
    assert.equal(res.headers.get('b'), '2');
    assert.equal(await res.text(), 'hi');
  });

  it('isHtml ignores parameters and case', () => {
    assert.ok(isHtml(new Response('', { headers: { 'Content-Type': 'Text/HTML; charset=utf-8' } })));
    assert.ok(!isHtml(new Response('', { headers: { 'Content-Type': 'application/json' } })));
    assert.ok(!isHtml(new Response('')));
  });

  it('fetchJson returns parsed json, or null on failure', async () => {
    stubFetch((url) => {
      if (url.endsWith('ok')) return Response.json({ a: 1 });
      if (url.endsWith('bad')) return new Response('not json');
      return new Response('', { status: 500 });
    });
    assert.deepEqual(await fetchJson('https://x/ok'), { a: 1 });
    assert.equal(await fetchJson('https://x/bad'), null);
    assert.equal(await fetchJson('https://x/err'), null);
  });

  it('builds error responses', async () => {
    assert.equal(notFound().status, 404);
    const res = errorResponse(500, 'boom');
    assert.equal(res.status, 500);
    assert.equal(await res.text(), 'boom');
  });
});
