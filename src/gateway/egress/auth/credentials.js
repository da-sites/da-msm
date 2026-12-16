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
import { rows } from '../../shared/config.js';
import { isCredentialId } from '../../shared/ids.js';
import { GatewayError } from '../../shared/response.js';

export async function resolveCredentials(env, org, config, connector, manifest) {
  const credentialRows = rows(config.sheet, 'credentials');
  const values = {};
  const ids = [];
  await Promise.all((manifest.auth?.credentials ?? []).map(async ({ name, required }) => {
    const id = credentialRows
      .find((row) => row.connector === connector && row.field === name)?.id?.trim();
    if (!id) {
      if (required) {
        throw new GatewayError(409, 'secret-missing', `credential ${name} of ${connector} is not set`);
      }
      return;
    }
    const record = isCredentialId(id) && await env.CREDENTIALS.get(`cred:${id}`, 'json');
    if (!record || record.org !== org || record.site !== config.site
      || record.connector !== connector || record.field !== name) {
      throw new GatewayError(409, 'secret-invalid', `credential ${name} of ${connector} is not valid`);
    }
    values[name] = record.value;
    ids.push(`${name}=${id}`);
  }));
  return { values, ids: ids.sort() };
}
