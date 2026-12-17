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
import { canWrite } from '../shared/backend.js';
import { isCredentialId } from '../shared/ids.js';
import { getManifest } from '../shared/manifests.js';
import {
  GatewayError, gatewayRoute, json, noContent,
} from '../shared/response.js';

const CONFIG_PATH = '/.da/loc/config/translation.json';
const REPLACED_TTL_SECONDS = 60 * 60;
const MAX_BODY_BYTES = 64 * 1024;
const MAX_VALUE_BYTES = 8 * 1024;

function invalid(message) {
  return new GatewayError(400, 'invalid-request', message);
}

function isName(value) {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9-_]*$/i.test(value);
}

function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const base64 = btoa(String.fromCharCode(...bytes));
  return `cred_${base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`;
}

async function checkWrite(env, token, org, site) {
  if (!await canWrite(env, token, org, site, CONFIG_PATH)) {
    throw new GatewayError(403, 'forbidden-config', `no write on ${CONFIG_PATH} of ${org}/${site}`);
  }
}

async function readBytes(request) {
  const reader = request.body?.getReader();
  const chunks = [];
  let size = 0;
  const pump = async () => {
    const { done, value } = await reader.read();
    if (done) {
      return;
    }
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      reader.cancel().catch(() => {});
      throw new GatewayError(413, 'payload-too-large', `body exceeds ${MAX_BODY_BYTES} bytes`);
    }
    chunks.push(value);
    await pump();
  };
  if (reader) {
    await pump();
  }
  return new Blob(chunks).arrayBuffer();
}

async function readBody(request) {
  const bytes = await readBytes(request);
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw invalid('body is not valid JSON');
  }
}

async function create({ env }, { request }) {
  const token = bearerToken(request);
  const body = await readBody(request);
  const {
    org, target, connector, field, value, replaces,
  } = body ?? {};
  const site = target?.site;
  if (!isName(org) || !isName(site)) {
    throw invalid('org and target.site are required');
  }
  if (!isName(connector) || typeof field !== 'string' || typeof value !== 'string' || !value) {
    throw invalid('connector, field, and value are required');
  }
  if (new TextEncoder().encode(value).length > MAX_VALUE_BYTES) {
    throw invalid(`value exceeds ${MAX_VALUE_BYTES} bytes`);
  }
  if (replaces !== undefined && !isCredentialId(replaces)) {
    throw invalid('replaces must be a credential id');
  }
  await checkWrite(env, token, org, site);

  const manifest = await getManifest(env, connector);
  if (!manifest) {
    throw invalid(`connector ${connector} is not allowed`);
  }
  if (!manifest.auth?.credentials?.some((c) => c.name === field)) {
    throw invalid(`connector ${connector} declares no credential ${field}`);
  }

  if (manifest.auth.profile === 'api-key-header' && /[\r\n\0]/.test(value)) {
    throw invalid('value is not a valid header value');
  }

  let old;
  if (replaces !== undefined) {
    old = await env.CREDENTIALS.get(`cred:${replaces}`, 'json');
    if (!old || old.org !== org || old.site !== site
      || old.connector !== connector || old.field !== field) {
      throw invalid('replaces must be a credential of the same org, site, connector, and field');
    }
  }

  const id = newId();
  await env.CREDENTIALS.put(`cred:${id}`, JSON.stringify({
    org,
    site,
    connector,
    field,
    value,
    createdAt: new Date().toISOString(),
  }));
  if (old && !old.expiresAt) {
    const expiresAt = new Date(Date.now() + REPLACED_TTL_SECONDS * 1000).toISOString();
    await env.CREDENTIALS.put(
      `cred:${replaces}`,
      JSON.stringify({ ...old, expiresAt }),
      { expirationTtl: REPLACED_TTL_SECONDS },
    );
  }
  return json({ id }, 201);
}

async function remove({ env }, { request, id }) {
  const token = bearerToken(request);
  const params = new URL(request.url).searchParams;
  const org = params.get('org');
  const site = params.get('site');
  if (!isName(org) || !isName(site)) {
    throw invalid('org and site are required');
  }
  if (!isCredentialId(id)) {
    throw invalid('id must be a credential id');
  }
  await checkWrite(env, token, org, site);
  const record = await env.CREDENTIALS.get(`cred:${id}`, 'json');
  if (!record || record.org !== org || record.site !== site) {
    throw new GatewayError(404, 'credential-not-found', 'credential not found');
  }
  await env.CREDENTIALS.delete(`cred:${id}`);
  return noContent();
}

export const credentials = gatewayRoute({ POST: create });

export const credential = gatewayRoute({ DELETE: remove });
