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
import { fill } from './templates.js';
import {
  bearerAuth, checkRefresh, checkSignIn, egressUrl, postToken, readToken, unsupported,
} from './token-endpoint.js';

function postJson(url, body, check, deadline) {
  return postToken({
    url, contentType: 'application/json', body: JSON.stringify(body), check,
  }, deadline);
}

async function signIn(auth, egressHosts, values, deadline) {
  const url = egressUrl(auth.tokenUrl, egressHosts);
  const text = await postJson(url, fill(auth.tokenRequest.body, values), checkSignIn, deadline);
  return readToken(text, auth.tokenResponse);
}

async function refresh(auth, egressHosts, refreshToken, deadline) {
  const url = egressUrl(auth.refresh.url, egressHosts);
  const body = fill(auth.refresh.body, { refreshToken });
  const text = await postJson(url, body, checkRefresh, deadline);
  return readToken(text, auth.tokenResponse, refreshToken);
}

async function renew(auth, egressHosts, values, previous, deadline) {
  if (previous?.refreshToken && auth.refresh) {
    try {
      return await refresh(auth, egressHosts, previous.refreshToken, deadline);
    } catch (e) {
      if (e.code === 'vendor-timeout') {
        throw e;
      }
    }
  }
  return signIn(auth, egressHosts, values, deadline);
}

/**
 * Returns the bearer headers for a `token-exchange` manifest. `renew` drops a cached token and
 * signs in again; it is null when the token was not taken from the cache.
 */
export default async function tokenExchange(
  { auth, egressHosts },
  values,
  key,
  deadline,
  keepAlive,
) {
  if (!auth.tokenUrl || !auth.tokenRequest?.body || !auth.tokenResponse?.accessToken) {
    throw unsupported('token-exchange needs tokenUrl, tokenRequest, and tokenResponse');
  }
  const load = (previous) => renew(auth, egressHosts, values, previous, deadline);
  return bearerAuth(key, load, deadline, keepAlive);
}
