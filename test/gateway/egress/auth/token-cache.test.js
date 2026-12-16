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
import sinon from 'sinon';
import {
  MAX_ENTRIES, cachedToken, clearTokenCache, forget, obtain,
} from '../../../../src/gateway/egress/auth/token-cache.js';

function token(accessToken, { expiresIn = 60000, refreshToken } = {}) {
  return { accessToken, expiresAt: Date.now() + expiresIn, refreshToken };
}

describe('token-cache', () => {
  let clock;
  beforeEach(() => {
    clock = sinon.useFakeTimers({ now: 1000000, toFake: ['Date'] });
  });
  afterEach(() => {
    clearTokenCache();
    clock.restore();
  });

  it('replaces a pending sign-in whose deadline passed', async () => {
    const dead = sinon.stub().returns(new Promise(() => {}));
    obtain('k', dead, Date.now() + 100);
    clock.tick(200);
    const fresh = token('t2');
    const result = await obtain('k', sinon.stub().resolves(fresh), Date.now() + 1000);
    assert.equal(result, fresh);
    assert.equal(cachedToken('k'), fresh);
  });

  it('shares a pending sign-in within its deadline', async () => {
    let resolve;
    const first = obtain('k', () => new Promise((r) => {
      resolve = r;
    }), Date.now() + 100);
    const load = sinon.stub().resolves(token('t2'));
    const second = obtain('k', load, Date.now() + 100);
    const fresh = token('t1');
    resolve(fresh);
    assert.equal(await first, fresh);
    assert.equal(await second, fresh);
    assert.ok(load.notCalled);
  });

  it('does not let a late result of a replaced sign-in overwrite the newer one', async () => {
    let resolve;
    obtain('k', () => new Promise((r) => {
      resolve = r;
    }), Date.now() + 100);
    clock.tick(200);
    const newer = token('t2');
    await obtain('k', sinon.stub().resolves(newer), Date.now() + 1000);
    resolve(token('late'));
    await Promise.resolve();
    assert.equal(cachedToken('k'), newer);
  });

  it('registers a sign-in with the keep-alive function', async () => {
    const keepAlive = sinon.spy();
    await obtain('k', sinon.stub().resolves(token('t1')), Date.now() + 100, keepAlive);
    assert.equal(keepAlive.callCount, 1);
    await keepAlive.firstCall.args[0];
  });

  it('keeps a failed sign-in from rejecting the keep-alive promise', async () => {
    const keepAlive = sinon.spy();
    await assert.rejects(obtain('k', sinon.stub().rejects(new Error('x')), Date.now() + 100, keepAlive));
    await keepAlive.firstCall.args[0];
  });

  it('drops an expired token that cannot be refreshed', async () => {
    await obtain('k', sinon.stub().resolves(token('t1', { expiresIn: 1000 })), Date.now() + 100);
    clock.tick(2000);
    assert.equal(cachedToken('k'), null);
    const load = sinon.stub().resolves(token('t2'));
    await obtain('k', load, Date.now() + 100);
    assert.equal(load.firstCall.args[0], undefined);
  });

  it('keeps an expired token that has a refresh token for the next sign-in', async () => {
    const old = token('t1', { expiresIn: 1000, refreshToken: 'r1' });
    await obtain('k', sinon.stub().resolves(old), Date.now() + 100);
    clock.tick(2000);
    assert.equal(cachedToken('k'), null);
    const load = sinon.stub().resolves(token('t2'));
    await obtain('k', load, Date.now() + 100);
    assert.equal(load.firstCall.args[0], old);
  });

  it('forgets only the given token', async () => {
    const t = token('t1');
    await obtain('k', sinon.stub().resolves(t), Date.now() + 100);
    forget('k', token('other'));
    assert.equal(cachedToken('k'), t);
    forget('k', t);
    assert.equal(cachedToken('k'), null);
  });

  it('caps the number of entries and evicts the oldest', async () => {
    for (let i = 0; i <= MAX_ENTRIES; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await obtain(`k${i}`, sinon.stub().resolves(token(`t${i}`)), Date.now() + 100);
    }
    assert.equal(cachedToken('k0'), null);
    assert.ok(cachedToken('k1'));
    assert.ok(cachedToken(`k${MAX_ENTRIES}`));
  });

  it('never evicts a pending sign-in within its deadline', async () => {
    let resolve;
    const pending = obtain('p', () => new Promise((r) => {
      resolve = r;
    }), Date.now() + 100);
    for (let i = 0; i < MAX_ENTRIES; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      await obtain(`k${i}`, sinon.stub().resolves(token(`t${i}`)), Date.now() + 100);
    }
    const load = sinon.stub();
    const shared = obtain('p', load, Date.now() + 100);
    const fresh = token('tp');
    resolve(fresh);
    assert.equal(await pending, fresh);
    assert.equal(await shared, fresh);
    assert.ok(load.notCalled);
    assert.equal(cachedToken('k0'), null);
  });

  it('lets the cache exceed the cap while every entry is pending', () => {
    for (let i = 0; i <= MAX_ENTRIES; i += 1) {
      obtain(`k${i}`, () => new Promise(() => {}), Date.now() + 100);
    }
    const load = sinon.stub();
    obtain('k0', load, Date.now() + 100);
    assert.ok(load.notCalled);
  });
});
