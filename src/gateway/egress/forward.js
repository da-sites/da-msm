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
import { GatewayError } from '../shared/response.js';
import { readLimited } from '../shared/streams.js';
import { MAX_BODY, timeout, tooLarge } from './limits.js';

const DEFAULT_REQUEST_HEADERS = [
  'accept', 'accept-language', 'content-type', 'if-match', 'if-none-match', 'if-modified-since',
];

const FORBIDDEN_REQUEST_HEADERS = [
  'authorization', 'proxy-authorization', 'cookie', 'host', 'content-length',
  'connection', 'keep-alive', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade',
  'forwarded', 'from', 'user-agent', 'x-real-ip', 'true-client-ip',
];

const STRIPPED_RESPONSE_HEADERS = [
  'set-cookie', 'content-length', 'content-encoding',
  'connection', 'keep-alive', 'proxy-connection', 'te', 'trailer', 'transfer-encoding', 'upgrade',
];

function encodeBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function isText(contentType) {
  const type = (contentType || '').split(';')[0].trim().toLowerCase();
  return type.startsWith('text/') || /[/+](json|xml)$/.test(type)
    || type === 'application/javascript' || type === 'application/x-www-form-urlencoded';
}

function isForbidden(name) {
  return FORBIDDEN_REQUEST_HEADERS.includes(name)
    || name.startsWith('x-forwarded-') || name.startsWith('cf-');
}

export function checkHeaders(headers, extra) {
  const added = Array.isArray(extra)
    ? extra.filter((n) => typeof n === 'string').map((n) => n.toLowerCase()).filter((n) => !isForbidden(n))
    : [];
  const allowed = [...DEFAULT_REQUEST_HEADERS, ...added];
  const name = Object.keys(headers).find((n) => !allowed.includes(n.toLowerCase()));
  if (name) {
    throw new GatewayError(400, 'header-not-allowed', `${name} is not an allowed request header`);
  }
}

export function outgoingHeaders(headers, auth) {
  const out = new Headers();
  for (const [name, value] of Object.entries(headers)) {
    out.set(name, value);
  }
  for (const [name, value] of Object.entries(auth)) {
    out.set(name, value);
  }
  return out;
}

async function respond(res, method) {
  if (method !== 'HEAD' && Number(res.headers.get('Content-Length')) > MAX_BODY) {
    res.body?.cancel().catch(() => {});
    throw tooLarge('vendor response');
  }
  const headers = {};
  for (const [name, value] of res.headers) {
    if (!STRIPPED_RESPONSE_HEADERS.includes(name)) {
      headers[name] = value;
    }
  }
  const bytes = await readLimited(res.body, MAX_BODY, () => tooLarge('vendor response'));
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

export async function forward(req, headers, deadline, renew) {
  const remaining = deadline - Date.now();
  if (remaining <= 0) {
    throw timeout();
  }
  const signal = AbortSignal.timeout(remaining);
  try {
    const res = await fetch(req.url, {
      method: req.method, headers, body: req.body, redirect: 'manual', signal,
    });
    if (res.status === 401 && renew) {
      res.body?.cancel().catch(() => {});
      return null;
    }
    return await respond(res, req.method);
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
