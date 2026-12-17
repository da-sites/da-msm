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
import { bearerToken } from '../shared/auth.js';
import { checkConfigWrite } from '../shared/config.js';
import { gatewayRoute, json } from '../shared/response.js';
import { authorize } from './auth/index.js';
import { resolveCredentials } from './auth/credentials.js';
import { checkHeaders, forward, outgoingHeaders } from './forward.js';
import { isAllowedUrl } from './hosts.js';
import { MAX_DEADLINE_MS, withDeadline } from './limits.js';
import { parse, readBody } from './request.js';
import {
  checkScope, checkWrite, denied, resolveConnector,
} from './scope.js';

async function run(env, token, req, deadline, audit, keepAlive) {
  const {
    org, site, locations, connector,
  } = req;
  if (locations.length) {
    await checkWrite(env, token, org, site, locations);
    await checkScope(env, token, org, site, locations);
  } else {
    await checkConfigWrite(env, token, org, site);
  }
  const { config, manifest } = await resolveConnector(env, token, org, site, connector.id);
  Object.assign(audit, {
    configSite: config.site, version: manifest.version, authProfile: manifest.auth.profile,
  });
  if (!locations.length && config.site !== site) {
    await checkConfigWrite(env, token, org, config.site);
  }
  const matched = isAllowedUrl(req.url, manifest.egressHosts);
  if (!matched) {
    throw denied('egress-denied', `${req.url.host} is not an egress host of ${connector.id}`);
  }
  Object.assign(audit, { vendorHost: matched });
  checkHeaders(req.headers, manifest.egressHeaders);
  const { values, ids } = await resolveCredentials(env, org, config, connector.id, manifest);
  const key = [org, config.site, connector.id, ...ids].join('/');
  const platform = { connector: connector.id, secret: env.PLATFORM_CREDENTIALS };
  const auth = await authorize(manifest, values, key, deadline, keepAlive, platform);
  const headers = outgoingHeaders(req.headers, auth.headers);
  const result = await forward(req, headers, deadline, auth.renew);
  return result ?? forward(req, outgoingHeaders(req.headers, await auth.renew()), deadline);
}

async function egress({ env, execCtx }, { request, audit }) {
  const start = Date.now();
  const token = bearerToken(request);
  const req = parse(await withDeadline(readBody(request), start + MAX_DEADLINE_MS));
  Object.assign(audit, {
    org: req.org,
    site: req.site,
    connector: req.connector.id,
    vendorMethod: req.method,
  });
  const deadline = start + req.deadlineMs;
  const keepAlive = (promise) => execCtx.waitUntil(promise);
  const result = await withDeadline(run(env, token, req, deadline, audit, keepAlive), deadline);
  Object.assign(audit, { vendorStatus: result.status });
  return json(result, 200, { 'Cache-Control': 'no-store' });
}

export default gatewayRoute({ POST: egress }, { audit: 'egress' });
