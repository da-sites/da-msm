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
import { GatewayError } from '../../shared/response.js';
import { readLimited } from '../../shared/streams.js';
import { isAllowedUrl } from '../hosts.js';
import { fill, readPointer } from './templates.js';
import { cachedToken, forget, obtain } from './token-cache.js';

const MAX_TOKEN_RESPONSE = 64 * 1024;
const EXPIRY_MARGIN_SECONDS = 60;

function authFailed(message) {
  return new GatewayError(502, 'auth-failed', message);
}

function unsupported(message) {
  return new GatewayError(501, 'auth-profile-unsupported', message);
}

function allowedUrl(value, egressHosts) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw unsupported(`token URL ${value} is not valid`);
  }
  if (!isAllowedUrl(url, egressHosts)) {
    throw new GatewayError(403, 'egress-denied', `${url.host} is not an egress host`);
  }
  return url;
}

async function post(url, body, deadline, check) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) {
    throw new GatewayError(504, 'vendor-timeout', 'the deadline passed');
  }
  const signal = AbortSignal.timeout(remaining);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify(body),
      redirect: 'manual',
      signal,
    });
    const failure = check(res.status);
    if (failure) {
      res.body?.cancel().catch(() => {});
      throw failure;
    }
    const tooLarge = () => authFailed('the token response is too large');
    const bytes = await readLimited(res.body, MAX_TOKEN_RESPONSE, tooLarge);
    return new TextDecoder().decode(bytes);
  } catch (e) {
    if (e instanceof GatewayError) {
      throw e;
    }
    if (signal.aborted) {
      throw new GatewayError(504, 'vendor-timeout', 'the vendor did not answer before the deadline');
    }
    throw authFailed('the token endpoint could not be reached');
  }
}

function isOk(status) {
  return status >= 200 && status < 300;
}

function readToken(auth, text, previousRefresh) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw authFailed('the token response is not JSON');
  }
  const { tokenResponse } = auth;
  const accessToken = readPointer(json, tokenResponse.accessToken);
  if (typeof accessToken !== 'string' || !accessToken) {
    throw authFailed('the token response has no access token');
  }
  const expiresIn = tokenResponse.expiresIn
    ? readPointer(json, tokenResponse.expiresIn) : undefined;
  const refreshToken = tokenResponse.refreshToken
    ? readPointer(json, tokenResponse.refreshToken) : undefined;
  const lifetime = typeof expiresIn === 'number' ? expiresIn - EXPIRY_MARGIN_SECONDS : 0;
  return {
    accessToken,
    expiresAt: lifetime > 0 ? Date.now() + lifetime * 1000 : 0,
    refreshToken: typeof refreshToken === 'string' && refreshToken ? refreshToken : previousRefresh,
  };
}

async function signIn(auth, egressHosts, values, deadline) {
  const url = allowedUrl(auth.tokenUrl, egressHosts);
  const text = await post(url, fill(auth.tokenRequest.body, values), deadline, (status) => {
    if (status >= 400 && status < 500) {
      return new GatewayError(409, 'vendor-sign-in-required', `the vendor rejected the credentials with ${status}`);
    }
    return isOk(status) ? null : authFailed(`the token endpoint returned ${status}`);
  });
  return readToken(auth, text);
}

async function refresh(auth, egressHosts, refreshToken, deadline) {
  const url = allowedUrl(auth.refresh.url, egressHosts);
  const text = await post(url, fill(auth.refresh.body, { refreshToken }), deadline, (status) => (
    isOk(status) ? null : authFailed(`the refresh endpoint returned ${status}`)));
  return readToken(auth, text, refreshToken);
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

function bearer(token) {
  return { Authorization: `Bearer ${token.accessToken}` };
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
  const sign = () => obtain(key, load, deadline, keepAlive);
  const cached = cachedToken(key);
  if (!cached) {
    return { headers: bearer(await sign()), renew: null };
  }
  return {
    headers: bearer(cached),
    renew: async () => {
      forget(key, cached);
      const current = cachedToken(key);
      return bearer(current ?? await sign());
    },
  };
}
