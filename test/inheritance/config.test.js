import assert from 'node:assert/strict';
import sinon from 'sinon';
import { getMsmMapping } from '../../src/inheritance/config.js';
import {
  env, msmConfig, restoreGlobals, stubFetch,
} from '../helpers.js';

describe('getMsmMapping', () => {
  afterEach(restoreGlobals);

  it('maps base/satellite and source/linked rows', async () => {
    stubFetch(() => msmConfig([
      { base: 'g', satellite: 'r' },
      { source: 'r', linked: 's' },
      { base: 'g', satellite: '' },
    ]));
    const mapping = await getMsmMapping('o1', new Headers(), env());
    assert.deepEqual([...mapping], [['r', 'g'], ['s', 'r']]);
  });

  it('forwards headers to the admin config endpoint', async () => {
    const requests = stubFetch(() => msmConfig([]));
    const headers = new Headers({ authorization: 'Bearer t' });
    await getMsmMapping('o2', headers, env());
    assert.equal(requests[0].url, 'https://admin.da.live/config/o2/');
    assert.equal(requests[0].opts.headers, headers);
  });

  it('caches per org', async () => {
    const requests = stubFetch(() => msmConfig([{ base: 'b', satellite: 's' }]));
    await getMsmMapping('o3', new Headers(), env());
    await getMsmMapping('o3', new Headers(), env());
    assert.equal(requests.length, 1);
  });

  it('refetches after the TTL', async () => {
    const clock = sinon.useFakeTimers({ now: 1000, toFake: ['Date'] });
    const requests = stubFetch(() => msmConfig([]));
    await getMsmMapping('o4', new Headers(), env());
    clock.tick(5 * 60 * 1000 + 1);
    await getMsmMapping('o4', new Headers(), env());
    clock.restore();
    assert.equal(requests.length, 2);
  });

  it('honours MSM_CONFIG_TTL_SECONDS', async () => {
    const clock = sinon.useFakeTimers({ now: 1000, toFake: ['Date'] });
    const requests = stubFetch(() => msmConfig([]));
    const vars = env({ MSM_CONFIG_TTL_SECONDS: '10' });
    await getMsmMapping('o7', new Headers(), vars);
    clock.tick(9000);
    await getMsmMapping('o7', new Headers(), vars);
    clock.tick(2000);
    await getMsmMapping('o7', new Headers(), vars);
    clock.restore();
    assert.equal(requests.length, 2);
  });

  it('returns an empty mapping, uncached, when the config is unavailable', async () => {
    const requests = stubFetch(() => new Response('no', { status: 401 }));
    assert.equal((await getMsmMapping('o5', new Headers(), env())).size, 0);
    await getMsmMapping('o5', new Headers(), env());
    assert.equal(requests.length, 2);
  });

  it('tolerates config without an msm sheet', async () => {
    stubFetch(() => Response.json({}));
    assert.equal((await getMsmMapping('o6', new Headers(), env())).size, 0);
  });
});
