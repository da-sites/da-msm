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

function encode(text) {
  const bytes = new TextEncoder().encode(text);
  return btoa(String.fromCharCode(...bytes));
}

export default async function basic({ auth }, values) {
  const [user, password] = (auth.credentials ?? []).map(({ name }) => values[name]);
  if (typeof user !== 'string' || !user || typeof password !== 'string' || !password) {
    throw new GatewayError(409, 'secret-missing', 'a credential the auth profile needs is not set');
  }
  if (user.includes(':')) {
    throw new GatewayError(409, 'secret-invalid', `credential ${auth.credentials[0].name} is not valid`);
  }
  return { headers: { Authorization: `Basic ${encode(`${user}:${password}`)}` }, renew: null };
}
