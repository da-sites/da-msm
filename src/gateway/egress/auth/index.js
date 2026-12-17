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
import apiKeyHeader from './api-key-header.js';
import oauthClientCredentials from './oauth-client-credentials.js';
import oauthPassword from './oauth-password.js';
import tokenExchange from './token-exchange.js';

const profiles = {
  'api-key-header': apiKeyHeader,
  'token-exchange': tokenExchange,
  'oauth-client-credentials': oauthClientCredentials,
  'oauth-password': oauthPassword,
};

/**
 * Returns the auth headers for a call, and a `renew` function when the vendor may reject a
 * cached token with a 401. `requestUrl` is the URL of the egress request.
 */
export async function authorize(manifest, values, key, deadline, keepAlive, requestUrl) {
  const profile = manifest.auth?.profile;
  if (!Object.hasOwn(profiles, profile ?? '')) {
    throw new GatewayError(501, 'auth-profile-unsupported', `auth profile ${profile} is not supported`);
  }
  const auth = await profiles[profile](manifest, values, key, deadline, keepAlive, requestUrl);
  if (Object.values(auth.headers).some((value) => typeof value !== 'string' || !value)) {
    throw new GatewayError(409, 'secret-missing', 'a credential the auth profile needs is not set');
  }
  return auth;
}
