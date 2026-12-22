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
  OAUTH_RESPONSE, bearerAuth, checkSignIn, egressUrl, postToken, readToken, unsupported,
} from './token-endpoint.js';

const FORM = {
  grant_type: 'client_credentials',
  client_id: '{{clientId}}',
  client_secret: '{{clientSecret}}',
};

async function signIn(auth, egressHosts, values, deadline) {
  const url = egressUrl(auth.tokenUrl, egressHosts);
  const body = new URLSearchParams(fill(FORM, values)).toString();
  const text = await postToken({
    url, contentType: 'application/x-www-form-urlencoded', body, check: checkSignIn,
  }, deadline);
  return readToken(text, OAUTH_RESPONSE);
}

/**
 * Returns the bearer headers for an `oauth-client-credentials` manifest (RFC 6749 §4.4, with
 * `client_secret_post`). An expired token signs in again.
 */
export default async function oauthClientCredentials(
  { auth, egressHosts },
  values,
  key,
  deadline,
  keepAlive,
) {
  if (!auth.tokenUrl) {
    throw unsupported('oauth-client-credentials needs tokenUrl');
  }
  const load = () => signIn(auth, egressHosts, values, deadline);
  return bearerAuth(key, load, deadline, keepAlive);
}
