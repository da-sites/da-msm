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
import { readPointer } from './templates.js';
import { cachedToken, forget, obtain } from './token-cache.js';

const MAX_TOKEN_RESPONSE = 64 * 1024;
const EXPIRY_MARGIN_SECONDS = 60;

/** JSON Pointers of a standard OAuth 2.0 token response (RFC 6749 §5.1) without a refresh token. */
export const OAUTH_RESPONSE = { accessToken: '/access_token', expiresIn: '/expires_in' };

/** JSON Pointers of a standard OAuth 2.0 token response that keeps the refresh token. */
export const OAUTH_REFRESH_RESPONSE = { ...OAUTH_RESPONSE, refreshToken: '/refresh_token' };

export function authFailed(message) {
  return new GatewayError(502, 'auth-failed', message);
}

export function unsupported(message) {
  return new GatewayError(501, 'auth-profile-unsupported', message);
}

/**
 * Parses a token endpoint URL and checks that its host is one of the manifest's `egressHosts`.
 */
export function egressUrl(value, egressHosts) {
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

function isOk(status) {
  return status >= 200 && status < 300;
}

/**
 * Maps a sign-in status: a `4xx` means the vendor rejected the credentials.
 */
export function checkSignIn(status) {
  if (status >= 400 && status < 500) {
    return new GatewayError(409, 'vendor-sign-in-required', `the vendor rejected the credentials with ${status}`);
  }
  return isOk(status) ? null : authFailed(`the token endpoint returned ${status}`);
}

export function checkRefresh(status) {
  return isOk(status) ? null : authFailed(`the refresh endpoint returned ${status}`);
}

/**
 * POSTs a serialized `body` to `url` before the deadline and returns the response text, at most
 * 64 KB. `check(status)` returns the error for a status, or null to read the body.
 */
export async function postToken({
  url, headers = {}, contentType, body, check,
}, deadline) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) {
    throw new GatewayError(504, 'vendor-timeout', 'the deadline passed');
  }
  const signal = AbortSignal.timeout(remaining);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { ...headers, 'content-type': contentType, accept: 'application/json' },
      body,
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

/**
 * Reads a token from a JSON response with the `accessToken`, `expiresIn`, and `refreshToken`
 * pointers. The token expires 60 seconds early; one without a usable lifetime has `expiresAt` 0.
 */
export function readToken(text, pointers, previousRefresh) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw authFailed('the token response is not JSON');
  }
  const accessToken = readPointer(json, pointers.accessToken);
  if (typeof accessToken !== 'string' || !accessToken) {
    throw authFailed('the token response has no access token');
  }
  const expiresIn = pointers.expiresIn ? readPointer(json, pointers.expiresIn) : undefined;
  const refreshToken = pointers.refreshToken
    ? readPointer(json, pointers.refreshToken) : undefined;
  const lifetime = typeof expiresIn === 'number' ? expiresIn - EXPIRY_MARGIN_SECONDS : 0;
  return {
    accessToken,
    expiresAt: lifetime > 0 ? Date.now() + lifetime * 1000 : 0,
    refreshToken: typeof refreshToken === 'string' && refreshToken ? refreshToken : previousRefresh,
  };
}

/**
 * Loads a token with `refresh(refreshToken)` when `previous` has a refresh token and `refresh` is
 * set, and with `signIn()` otherwise or when the refresh fails before the deadline.
 */
export async function refreshOrSignIn(previous, refresh, signIn) {
  if (previous?.refreshToken && refresh) {
    try {
      return await refresh(previous.refreshToken);
    } catch (e) {
      if (e.code === 'vendor-timeout') {
        throw e;
      }
    }
  }
  return signIn();
}

function bearer(token) {
  return { Authorization: `Bearer ${token.accessToken}` };
}

/**
 * Returns the bearer headers for the token cached under `key`, or for a new one from
 * `load(previous)`. `renew` drops a cached token and loads a new one; it is null when the token
 * was not taken from the cache.
 */
export async function bearerAuth(key, load, deadline, keepAlive) {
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
