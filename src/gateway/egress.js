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
import { bearerToken } from './auth.js';
import { canWrite, readSource } from './backend.js';
import { isName, readEffectiveConfig, rows } from './config.js';
import { isAllowedUrl } from './hosts.js';
import { getManifest } from './manifests.js';
import { authHeaders } from './profiles.js';
import { GatewayError, gatewayRoute, json } from './response.js';

const LOCATIONS_CONFIG = '/.da/loc/config/locations.json';
const MAX_LOCATIONS = 50;
const MAX_BODY = 10 * 1024 * 1024;
const MAX_ENVELOPE = MAX_BODY + 1024 * 1024;
const MAX_DEADLINE_MS = 30 * 1000;
const MAX_REDIRECTS = 5;
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'];

const STRIPPED_REQUEST_HEADERS = [
  'authorization', 'proxy-authorization', 'cookie', 'host', 'content-length',
  'connection', 'keep-alive', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade',
];

const STRIPPED_RESPONSE_HEADERS = [
  'set-cookie', 'content-length', 'content-encoding',
  'connection', 'keep-alive', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade',
];

function invalid(message) {
  return new GatewayError(400, 'invalid-request', message);
}

function denied(code, message) {
  return new GatewayError(403, code, message);
}

function isLocation(path) {
  return typeof path === 'string' && path.startsWith('/') && !path.includes('%')
    && !path.split('/').includes('..');
}

function normalizePath(path) {
  const trimmed = path.replace(/\/+$/, '');
  return trimmed || '/';
}

function encodeBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function decodeBase64(value) {
  try {
    return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
  } catch {
    throw invalid('request.body is not valid base64');
  }
}

function isText(contentType) {
  const type = (contentType || '').split(';')[0].trim().toLowerCase();
  return type.startsWith('text/') || /[/+](json|xml)$/.test(type)
    || type === 'application/javascript' || type === 'application/x-www-form-urlencoded';
}

function timeout() {
  return new GatewayError(504, 'vendor-timeout', 'the deadline passed');
}

function tooLarge(what) {
  return new GatewayError(413, 'payload-too-large', `${what} is larger than 10 MB`);
}

async function readLimited(stream, limit, what) {
  const chunks = [];
  let size = 0;
  const reader = stream?.getReader();
  const pump = async () => {
    const { done, value } = await reader.read();
    if (done) {
      return;
    }
    size += value.length;
    if (size > limit) {
      reader.cancel().catch(() => {});
      throw tooLarge(what);
    }
    chunks.push(value);
    await pump();
  };
  if (reader) {
    await pump();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

async function readBody(request) {
  if (Number(request.headers.get('Content-Length')) > MAX_ENVELOPE) {
    throw tooLarge('request');
  }
  const bytes = await readLimited(request.body, MAX_ENVELOPE, 'request');
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw invalid('body is not valid JSON');
  }
}

function parse(body) {
  const {
    connector, scope, request, deadlineMs,
  } = body ?? {};
  if (!isName(connector?.id) || typeof connector?.version !== 'string') {
    throw invalid('connector.id and connector.version are required');
  }
  if (!isName(scope?.org) || !isName(scope?.site) || !Array.isArray(scope?.locations)) {
    throw invalid('scope.org, scope.site, and scope.locations are required');
  }
  if (scope.locations.length > MAX_LOCATIONS) {
    throw invalid(`scope has more than ${MAX_LOCATIONS} locations`);
  }
  if (!scope.locations.every(isLocation)) {
    throw invalid('scope.locations must be absolute paths without .. or %');
  }
  if (deadlineMs !== undefined && !(Number.isFinite(deadlineMs) && deadlineMs > 0)) {
    throw invalid('deadlineMs must be a positive number');
  }
  const {
    url, method = 'GET', headers = {}, body: payload, bodyEncoding,
  } = request ?? {};
  let target;
  try {
    target = new URL(url);
  } catch {
    throw invalid('request.url is not a valid URL');
  }
  if (!METHODS.includes(method)) {
    throw invalid(`request.method ${method} is not supported`);
  }
  if (typeof headers !== 'object' || Array.isArray(headers)
    || !Object.values(headers).every((v) => typeof v === 'string')) {
    throw invalid('request.headers must map names to strings');
  }
  if (payload !== undefined && payload !== null && typeof payload !== 'string') {
    throw invalid('request.body must be a string');
  }
  if (bodyEncoding !== undefined && bodyEncoding !== 'base64') {
    throw invalid('request.bodyEncoding must be base64');
  }
  if (payload && (method === 'GET' || method === 'HEAD')) {
    throw invalid(`a ${method} request has no body`);
  }
  const encoded = payload && bodyEncoding !== 'base64' ? new TextEncoder().encode(payload) : payload;
  if (encoded && encoded.length > MAX_BODY) {
    throw tooLarge('request.body');
  }
  return {
    connector,
    org: scope.org,
    site: scope.site,
    locations: [...new Set(scope.locations.map(normalizePath))],
    deadlineMs: Math.min(deadlineMs ?? MAX_DEADLINE_MS, MAX_DEADLINE_MS),
    url: target,
    method,
    headers,
    body: payload && bodyEncoding === 'base64' ? decodeBase64(payload) : (encoded || undefined),
  };
}

async function checkWrite(env, token, org, site, locations) {
  const results = await Promise.all(
    locations.map((location) => canWrite(env, token, org, site, location)),
  );
  const index = results.indexOf(false);
  if (index >= 0) {
    throw denied('forbidden-target', `no write on ${org}/${site}${locations[index]}`);
  }
}

async function checkScope(env, token, org, site, locations) {
  const { status, json: sheet } = await readSource(env, token, org, site, LOCATIONS_CONFIG);
  const targets = new Set(status === 200
    ? rows(sheet, 'locations')
      .filter((row) => typeof row.source === 'string' && row.source.trim())
      .map((row) => normalizePath(typeof row.path === 'string' && row.path.trim() ? row.path.trim() : '/'))
    : []);
  const outside = locations.find((location) => !targets.has(location));
  if (outside) {
    throw denied('scope-invalid', `${outside} is not a target location of ${org}/${site}`);
  }
}

async function resolveConnector(env, token, org, site, id) {
  const config = await readEffectiveConfig(env, token, org, site);
  const listed = config && rows(config.sheet, 'connectors').some((row) => row.id?.trim() === id);
  const manifest = listed && await getManifest(env, id);
  if (!manifest) {
    throw denied('connector-not-allowed', `connector ${id} is not allowed for ${org}/${site}`);
  }
  return { config, manifest };
}

async function resolveCredentials(env, org, config, connector, manifest) {
  const credentialRows = rows(config.sheet, 'credentials');
  const values = {};
  await Promise.all((manifest.credentials ?? []).map(async ({ name, required }) => {
    const id = credentialRows
      .find((row) => row.connector === connector && row.field === name)?.id?.trim();
    if (!id) {
      if (required) {
        throw new GatewayError(409, 'secret-missing', `credential ${name} of ${connector} is not set`);
      }
      return;
    }
    const record = await env.CREDENTIALS.get(`cred:${id}`, 'json');
    if (!record || record.org !== org || record.site !== config.site
      || record.connector !== connector || record.field !== name) {
      throw new GatewayError(409, 'secret-invalid', `credential ${name} of ${connector} is not valid`);
    }
    values[name] = record.value;
  }));
  return values;
}

function outgoingHeaders(headers, auth) {
  const out = new Headers();
  for (const [name, value] of Object.entries(headers)) {
    if (!STRIPPED_REQUEST_HEADERS.includes(name.toLowerCase())) {
      out.set(name, value);
    }
  }
  for (const [name, value] of Object.entries(auth)) {
    out.set(name, value);
  }
  return out;
}

async function respond(res) {
  if (Number(res.headers.get('Content-Length')) > MAX_BODY) {
    res.body?.cancel().catch(() => {});
    throw tooLarge('vendor response');
  }
  const headers = {};
  for (const [name, value] of res.headers) {
    if (!STRIPPED_RESPONSE_HEADERS.includes(name)) {
      headers[name] = value;
    }
  }
  const bytes = await readLimited(res.body, MAX_BODY, 'vendor response');
  const text = isText(res.headers.get('Content-Type'));
  const body = text ? new TextDecoder().decode(bytes) : encodeBase64(bytes);
  const size = text ? new TextEncoder().encode(body).length : body.length;
  if (size > MAX_BODY) {
    throw tooLarge('vendor response');
  }
  return {
    status: res.status, headers, body, ...(text || !bytes.length ? {} : { bodyEncoding: 'base64' }),
  };
}

async function send(target, headers, egressHosts, signal, hop) {
  const res = await fetch(target.url, {
    method: target.method, headers, body: target.body, redirect: 'manual', signal,
  });
  const location = res.headers.get('Location');
  if (res.status < 300 || res.status > 399 || !location) {
    return respond(res);
  }
  if (hop === MAX_REDIRECTS) {
    throw new GatewayError(502, 'vendor-unreachable', 'too many redirects');
  }
  const url = new URL(location, target.url);
  if (!isAllowedUrl(url, egressHosts)) {
    throw denied('egress-denied', `redirect to ${url.host} is not allowed`);
  }
  const toGet = res.status === 303
    || ((res.status === 301 || res.status === 302) && target.method === 'POST');
  const next = toGet ? { url, method: 'GET' } : { ...target, url };
  return send(next, headers, egressHosts, signal, hop + 1);
}

async function forward(req, headers, egressHosts, deadline) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) {
    throw timeout();
  }
  const signal = AbortSignal.timeout(remaining);
  try {
    return await send(req, headers, egressHosts, signal, 0);
  } catch (e) {
    if (e instanceof GatewayError) {
      throw e;
    }
    if (signal.aborted) {
      throw new GatewayError(504, 'vendor-timeout', 'the vendor did not answer before the deadline');
    }
    throw new GatewayError(502, 'vendor-unreachable', 'the vendor could not be reached');
  }
}

async function withDeadline(promise, deadline) {
  let timer;
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => reject(timeout()), Math.max(deadline - Date.now(), 0));
  });
  try {
    return await Promise.race([promise, expired]);
  } finally {
    clearTimeout(timer);
  }
}

async function run(env, token, req, deadline) {
  const {
    org, site, locations, connector,
  } = req;
  await checkWrite(env, token, org, site, locations);
  await checkScope(env, token, org, site, locations);
  const { config, manifest } = await resolveConnector(env, token, org, site, connector.id);
  if (!isAllowedUrl(req.url, manifest.egressHosts)) {
    throw denied('egress-denied', `${req.url.host} is not an egress host of ${connector.id}`);
  }
  const values = await resolveCredentials(env, org, config, connector.id, manifest);
  const headers = outgoingHeaders(req.headers, authHeaders(manifest.auth, values));
  return forward(req, headers, manifest.egressHosts, deadline);
}

async function egress({ env, log }, { request }) {
  const start = Date.now();
  const token = bearerToken(request);
  const req = parse(await withDeadline(readBody(request), start + MAX_DEADLINE_MS));
  if (!req.locations.length) {
    throw denied('scope-required', 'scope.locations is empty');
  }
  const deadline = start + req.deadlineMs;
  const result = await withDeadline(run(env, token, req, deadline), deadline);
  const { org, site, connector } = req;
  log.info(`egress ${org}/${site} ${connector.id}@${connector.version} ${req.method} ${req.url.host} ${result.status} ${Date.now() - start}ms`);
  return json(result, 200, { 'Cache-Control': 'no-store' });
}

export default gatewayRoute({ POST: egress });
