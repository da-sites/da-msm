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
import { GatewayError } from './response.js';

const profiles = {
  'api-key-header': (auth, values) => ({ [auth.header]: values[auth.credentials?.[0]?.name] }),
};

export function authHeaders(auth, values) {
  if (!Object.hasOwn(profiles, auth?.profile ?? '')) {
    throw new GatewayError(501, 'auth-profile-unsupported', `auth profile ${auth?.profile} is not supported`);
  }
  const headers = profiles[auth.profile](auth, values);
  if (Object.values(headers).some((value) => typeof value !== 'string' || !value)) {
    throw new GatewayError(409, 'secret-missing', 'a credential the auth profile needs is not set');
  }
  return headers;
}
