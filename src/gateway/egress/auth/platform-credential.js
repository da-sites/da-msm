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
import {
  OAUTH_RESPONSE, authFailed, bearerAuth, postToken, readToken, unsupported,
} from './token-endpoint.js';

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const JWT_BEARER = 'urn:ietf:params:oauth:grant-type:jwt-bearer';
const ASSERTION_LIFETIME_SECONDS = 3600;
const SIGNING = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };

function isObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isText(value) {
  return typeof value === 'string' && !!value;
}

/**
 * Returns the `PLATFORM_CREDENTIALS` entry of a connector. The entries are the allow list.
 */
function platformEntry(secret, connector) {
  let entries = {};
  if (secret) {
    try {
      entries = JSON.parse(secret);
    } catch {
      entries = null;
    }
    if (!isObject(entries)) {
      throw authFailed('the platform credentials are not valid');
    }
  }
  if (!Object.hasOwn(entries, connector)) {
    throw new GatewayError(403, 'connector-not-allowed', `connector ${connector} may not use platform credentials`);
  }
  return entries[connector];
}

function googleAccount(entry, connector) {
  const invalid = () => authFailed(`the platform credential of ${connector} is not valid`);
  if (!isObject(entry)) {
    throw invalid();
  }
  if (entry.type !== 'google-service-account') {
    throw unsupported(`platform credential type of ${connector} is not supported`);
  }
  const { scope, key } = entry;
  if (!isText(scope) || !isObject(key) || !isText(key.client_email) || !isText(key.private_key)) {
    throw invalid();
  }
  return {
    scope, email: key.client_email, pem: key.private_key, invalid,
  };
}

function base64url(bytes) {
  let binary = '';
  bytes.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function encodeJson(value) {
  return base64url(new TextEncoder().encode(JSON.stringify(value)));
}

async function importKey(pem, invalid) {
  try {
    const body = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');
    const der = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
    return await crypto.subtle.importKey('pkcs8', der, SIGNING, false, ['sign']);
  } catch {
    throw invalid();
  }
}

/**
 * Builds a JWT bearer assertion for a Google service account (RFC 7523 §2.1), signed with RS256.
 */
async function assertion({
  scope, email, pem, invalid,
}) {
  const iat = Math.floor(Date.now() / 1000);
  const unsigned = `${encodeJson({ alg: 'RS256', typ: 'JWT' })}.${encodeJson({
    iss: email, scope, aud: GOOGLE_TOKEN_URL, iat, exp: iat + ASSERTION_LIFETIME_SECONDS,
  })}`;
  const key = await importKey(pem, invalid);
  const signature = await crypto.subtle.sign(SIGNING, key, new TextEncoder().encode(unsigned));
  return `${unsigned}.${base64url(new Uint8Array(signature))}`;
}

function checkPlatform(status) {
  return status >= 200 && status < 300 ? null : authFailed(`the token endpoint returned ${status}`);
}

async function signIn(account, deadline) {
  const body = new URLSearchParams({
    grant_type: JWT_BEARER, assertion: await assertion(account),
  }).toString();
  const text = await postToken({
    url: GOOGLE_TOKEN_URL, contentType: 'application/x-www-form-urlencoded', body, check: checkPlatform,
  }, deadline);
  return readToken(text, OAUTH_RESPONSE);
}

/**
 * Returns the bearer headers for a `platform-credential` manifest, with the credential the
 * gateway holds for the connector in `PLATFORM_CREDENTIALS`. All orgs and sites share one token.
 */
export default async function platformCredential(
  manifest,
  values,
  key,
  deadline,
  keepAlive,
  { connector, secret },
) {
  const account = googleAccount(platformEntry(secret, connector), connector);
  const load = () => signIn(account, deadline);
  return bearerAuth(`platform/${connector}`, load, deadline, keepAlive);
}
