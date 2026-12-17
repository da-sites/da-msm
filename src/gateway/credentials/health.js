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
import { isName, readTranslationConfig, rows } from '../shared/config.js';
import { isCredentialId } from '../shared/ids.js';
import { getManifest } from '../shared/manifests.js';
import { GatewayError, gatewayRoute, json } from '../shared/response.js';

async function fieldStatus(env, org, site, connector, field, id) {
  if (!id) {
    return 'not-set';
  }
  if (!isCredentialId(id)) {
    return 'invalid';
  }
  const record = await env.CREDENTIALS.get(`cred:${id}`, 'json');
  const valid = record && record.org === org && record.site === site
    && record.connector === connector && record.field === field;
  return valid ? 'set' : 'invalid';
}

async function connectorHealth(env, org, site, connector, credentialRows) {
  const ids = new Map(credentialRows
    .filter((row) => row.connector === connector && row.field)
    .map((row) => [row.field, row.id?.trim()]));
  const manifest = await getManifest(env, connector);
  const declared = (manifest?.auth?.credentials ?? []).map((c) => c.name);
  const fields = new Set([...declared, ...ids.keys()]);
  const entries = await Promise.all([...fields].map(async (field) => [
    field,
    { status: await fieldStatus(env, org, site, connector, field, ids.get(field)) },
  ]));
  return Object.fromEntries(entries);
}

async function health({ env }, { request }) {
  const token = bearerToken(request);
  const params = new URL(request.url).searchParams;
  const org = params.get('org');
  const site = params.get('site');
  if (!isName(org) || !isName(site)) {
    throw new GatewayError(400, 'invalid-request', 'org and site are required');
  }
  const config = await readTranslationConfig(env, token, org, site);
  if (!config) {
    throw new GatewayError(404, 'translation-config-not-found', `${org}/${site} has no translation config`);
  }
  const headers = { 'Cache-Control': 'no-store' };
  if (config.use) {
    return json({ use: config.use, connectors: {} }, 200, headers);
  }
  const credentialRows = rows(config.sheet, 'credentials');
  const connectors = [...new Set(rows(config.sheet, 'connectors')
    .map((row) => row.id?.trim())
    .filter(Boolean))];
  const entries = await Promise.all(connectors.map(async (connector) => [
    connector,
    await connectorHealth(env, org, site, connector, credentialRows),
  ]));
  return json({ connectors: Object.fromEntries(entries) }, 200, headers);
}

export default gatewayRoute({ GET: health });
