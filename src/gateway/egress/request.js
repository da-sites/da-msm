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
import { isName } from '../shared/config.js';
import { GatewayError } from '../shared/response.js';
import { readLimited } from '../shared/streams.js';
import {
  MAX_BODY, MAX_DEADLINE_MS, MAX_ENVELOPE, tooLarge,
} from './limits.js';

const MAX_LOCATIONS = 50;
const RESERVED_SEGMENTS = ['.da'];
const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'];

function invalid(message) {
  return new GatewayError(400, 'invalid-request', message);
}

function isLocation(path) {
  if (path === '/') {
    return true;
  }
  return typeof path === 'string' && /^(\/[A-Za-z0-9._-]+)+\/?$/.test(path)
    && !path.split('/').some((segment) => segment === '.' || segment === '..')
    && !RESERVED_SEGMENTS.includes(path.split('/')[1]);
}

export function normalizePath(path) {
  const trimmed = path.replace(/\/+$/, '');
  return trimmed || '/';
}

function decodeBase64(value) {
  try {
    return Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
  } catch {
    throw invalid('request.body is not valid base64');
  }
}

export async function readBody(request) {
  if (Number(request.headers.get('Content-Length')) > MAX_ENVELOPE) {
    throw tooLarge('request');
  }
  const bytes = await readLimited(request.body, MAX_ENVELOPE, () => tooLarge('request'));
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw invalid('body is not valid JSON');
  }
}

export function parse(body) {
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
    throw invalid('scope.locations must be paths of letters, digits, ., _, and - segments');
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
  if (typeof headers !== 'object' || headers === null || Array.isArray(headers)
    || !Object.values(headers).every((v) => typeof v === 'string')) {
    throw invalid('request.headers must map names to strings');
  }
  if (Object.values(headers).some((v) => /[\r\n\0]/.test(v))) {
    throw invalid('request.headers values must not contain control characters');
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
