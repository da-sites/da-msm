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
import { isHostname } from '../../shared/hostnames.js';
import { fill } from './templates.js';
import {
  OAUTH_REFRESH_RESPONSE, bearerAuth, checkRefresh, checkSignIn, egressUrl, postToken, readToken,
  refreshOrSignIn, unsupported,
} from './token-endpoint.js';

const CREDENTIALS = {
  clientId: '{{clientId}}',
  clientSecret: '{{clientSecret}}',
  username: '{{username}}',
  password: '{{password}}',
};
const HOST_URL = 'https://{{host}}/';
const PLACEHOLDER = /\{\{|\}\}/;

function formEncode(value) {
  return new URLSearchParams([['', value]]).toString().slice(1);
}

/**
 * Returns the token URL with `{{host}}` replaced by the site's `host` credential. `{{host}}` is
 * only allowed as the whole host. The egress request URL is never used.
 */
function resolveTokenUrl(template, host) {
  if (!template.startsWith(HOST_URL)) {
    if (PLACEHOLDER.test(template)) {
      throw unsupported('oauth-password allows only {{host}} as the host of tokenUrl');
    }
    return template;
  }
  const path = template.slice(HOST_URL.length - 1);
  if (PLACEHOLDER.test(path)) {
    throw unsupported('oauth-password allows only {{host}} as the host of tokenUrl');
  }
  if (typeof host !== 'string' || !host) {
    throw new GatewayError(409, 'secret-missing', 'a credential the auth profile needs is not set: host');
  }
  if (!isHostname(host)) {
    throw new GatewayError(409, 'secret-invalid', 'credential host is not a host name');
  }
  return `https://${host.toLowerCase()}${path}`;
}

function tokenUrl(template, host, egressHosts) {
  const filled = resolveTokenUrl(template, host);
  if (filled === template) {
    return egressUrl(filled, egressHosts);
  }
  try {
    return egressUrl(filled, egressHosts);
  } catch {
    throw new GatewayError(403, 'egress-denied', 'credential host is not an egress host');
  }
}

function post(url, client, form, check, deadline) {
  return postToken({
    url,
    headers: { Authorization: client },
    contentType: 'application/x-www-form-urlencoded',
    body: new URLSearchParams(form).toString(),
    check,
  }, deadline);
}

/**
 * Returns the bearer headers for an `oauth-password` manifest (RFC 6749 §4.3, with
 * `client_secret_basic`). An expired token is refreshed with its refresh token, or signs in
 * again. A `tokenUrl` with `{{host}}` uses the site's `host` credential, whose id is part of
 * the cache key.
 */
export default async function oauthPassword(
  { auth, egressHosts },
  values,
  key,
  deadline,
  keepAlive,
) {
  if (typeof auth.tokenUrl !== 'string' || !auth.tokenUrl) {
    throw unsupported('oauth-password needs tokenUrl');
  }
  const url = tokenUrl(auth.tokenUrl, values.host, egressHosts);
  const {
    clientId, clientSecret, username, password,
  } = fill(CREDENTIALS, values);
  const client = `Basic ${btoa(`${formEncode(clientId)}:${formEncode(clientSecret)}`)}`;
  const signIn = async () => {
    const form = { grant_type: 'password', username, password };
    const text = await post(url, client, form, checkSignIn, deadline);
    return readToken(text, OAUTH_REFRESH_RESPONSE);
  };
  const refresh = async (refreshToken) => {
    const form = { grant_type: 'refresh_token', refresh_token: refreshToken };
    const text = await post(url, client, form, checkRefresh, deadline);
    return readToken(text, OAUTH_REFRESH_RESPONSE, refreshToken);
  };
  const load = (previous) => refreshOrSignIn(previous, refresh, signIn);
  return bearerAuth(key, load, deadline, keepAlive);
}
