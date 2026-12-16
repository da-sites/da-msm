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
import { MANIFESTS } from '../manifests/index.js';
import { GatewayError } from './response.js';

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

function unavailable(label) {
  return new GatewayError(502, 'backend-error', `manifest of ${label} is not available`);
}

async function download(url, label) {
  let manifest;
  try {
    const res = await fetch(url);
    manifest = res.ok ? await res.json() : null;
  } catch {
    manifest = null;
  }
  if (!manifest) {
    throw unavailable(label);
  }
  return manifest;
}

function isLocalFolder(value) {
  if (typeof value !== 'string' || !value.endsWith('/')) {
    return false;
  }
  let url;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return ['http:', 'https:'].includes(url.protocol) && LOOPBACK.includes(url.hostname)
    && url.pathname.endsWith('/') && !url.search && !url.hash;
}

function isUrlEntry(entry) {
  return Object.hasOwn(entry, 'url');
}

function allowsUrls(env) {
  return env.ALLOW_CONNECTOR_URLS === 'true';
}

export function listConnectors(env) {
  const connectors = env.CONNECTORS ?? {};
  if (allowsUrls(env)) {
    return connectors;
  }
  return Object.fromEntries(Object.entries(connectors).filter(([, entry]) => !isUrlEntry(entry)));
}

export async function getManifest(env, id) {
  const entry = Object.hasOwn(env.CONNECTORS ?? {}, id) ? env.CONNECTORS[id] : null;
  if (!entry) {
    return null;
  }
  if (isUrlEntry(entry)) {
    if (!allowsUrls(env) || !isLocalFolder(entry.url)) {
      throw new GatewayError(502, 'backend-error', `${id} has a url entry, which only local mode allows`);
    }
    return download(new URL('connector.json', entry.url).href, `${id} at ${entry.url}`);
  }
  const { version, integrity } = entry;
  const manifest = Object.hasOwn(MANIFESTS, `${id}@${version}`) ? MANIFESTS[`${id}@${version}`] : null;
  if (!manifest) {
    throw new GatewayError(502, 'backend-error', `manifest of ${id}@${version} is not available`);
  }
  if (manifest.integrity !== integrity || manifest.version !== version) {
    throw new GatewayError(502, 'backend-error', `manifest of ${id}@${version} does not match the allow list`);
  }
  return structuredClone(manifest);
}
