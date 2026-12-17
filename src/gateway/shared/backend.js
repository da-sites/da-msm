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

const DETECTION_TTL_MS = 60 * 60 * 1000;

const helix6 = new Map();

const sources = new Map();

function backendError(message) {
  return new GatewayError(502, 'backend-error', message);
}

async function backendFetch(url, opts) {
  try {
    return await fetch(url, opts);
  } catch {
    throw backendError(`backend unreachable: ${new URL(url).host}`);
  }
}

async function detectHelix6(env, org, site) {
  const res = await backendFetch(`${env.AEM_ADMIN_ORIGIN}/ping/${org}/${site}`);
  if (!res.ok) {
    throw backendError(`helix version detection failed with ${res.status}`);
  }
  return res.headers.has('x-api-upgrade-available');
}

export function isHelix6(env, org, site) {
  const key = `${org}/${site}`;
  const cached = helix6.get(key);
  if (cached && Date.now() < cached.expires) {
    return cached.detection;
  }
  const detection = detectHelix6(env, org, site);
  helix6.set(key, { detection, expires: Date.now() + DETECTION_TTL_MS });
  detection.catch(() => helix6.delete(key));
  return detection;
}

export function clearHelixCache() {
  helix6.clear();
  sources.clear();
}

function checkStatus(res) {
  if (res.status === 401) {
    throw new GatewayError(401, 'unauthenticated', 'the backend rejected the token');
  }
  if (res.status >= 500) {
    throw backendError(`backend returned ${res.status}`);
  }
}

async function helix5Actions(env, token, org, site, path) {
  const res = await backendFetch(`${env.ADMIN_ORIGIN}/source/${org}/${site}${path}`, {
    method: 'HEAD',
    headers: { Authorization: `Bearer ${token}` },
  });
  checkStatus(res);
  if (res.status === 403) {
    return [];
  }
  if (res.status !== 200 && res.status !== 404) {
    throw backendError(`source returned ${res.status}`);
  }
  const header = res.headers.get('x-da-actions') || '';
  return header.slice(header.indexOf('=') + 1).split(',');
}

async function helix6Actions(env, token, org, site, path) {
  const res = await backendFetch(`${env.AEM_API_ORIGIN}/${org}/sites/${site}/status${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  checkStatus(res);
  if (res.status === 403) {
    return [];
  }
  if (!res.ok) {
    throw backendError(`status returned ${res.status}`);
  }
  let body;
  try {
    body = await res.json();
  } catch {
    throw backendError('status response is not valid JSON');
  }
  return body.preview?.permissions ?? [];
}

export async function canWrite(env, token, org, site, path) {
  const actions = await isHelix6(env, org, site)
    ? await helix6Actions(env, token, org, site, path)
    : await helix5Actions(env, token, org, site, path);
  return actions.includes('write');
}

export async function readSource(env, token, org, site, path) {
  const url = await isHelix6(env, org, site)
    ? `${env.AEM_API_ORIGIN}/${org}/sites/${site}/source${path}`
    : `${env.ADMIN_ORIGIN}/source/${org}/${site}${path}`;
  const cached = sources.get(url);
  const headers = { Authorization: `Bearer ${token}` };
  if (cached) {
    headers['If-None-Match'] = cached.etag;
  }
  const res = await backendFetch(url, { headers });
  checkStatus(res);
  if (res.status === 304 && cached) {
    return { status: 200, json: cached.json };
  }
  if (res.status === 403 || res.status === 404) {
    return { status: res.status };
  }
  if (res.status !== 200) {
    throw backendError(`source returned ${res.status}`);
  }
  let json;
  try {
    json = await res.json();
  } catch {
    throw backendError(`source ${path} is not valid JSON`);
  }
  const etag = res.headers.get('ETag');
  if (etag) {
    sources.set(url, { etag, json });
  } else {
    sources.delete(url);
  }
  return { status: 200, json };
}
