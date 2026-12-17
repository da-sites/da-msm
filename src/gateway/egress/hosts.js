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
const RESERVED_SUFFIXES = [
  'localhost', 'local', 'internal', 'intranet', 'corp', 'home', 'lan', 'private',
  'home.arpa', 'arpa', 'onion', 'test', 'invalid', 'example', 'alt',
];

const SHARED_HOSTING_SUFFIXES = [
  'workers.dev', 'pages.dev', 'amazonaws.com', 'cloudfront.net', 'azurewebsites.net',
  'azureedge.net', 'blob.core.windows.net', 'appspot.com', 'run.app', 'cloudfunctions.net',
  'firebaseapp.com', 'web.app', 'herokuapp.com', 'vercel.app', 'netlify.app', 'github.io',
  'githubusercontent.com', 'ngrok.io', 'ngrok-free.app', 'trycloudflare.com',
];

function isIpLiteral(hostname) {
  return hostname.startsWith('[') || /^\d+(\.\d+){3}$/.test(hostname);
}

function isReserved(hostname) {
  return !hostname.includes('.') || hostname.endsWith('.')
    || RESERVED_SUFFIXES.some((suffix) => hostname === suffix || hostname.endsWith(`.${suffix}`));
}

function isBroadWildcard(base) {
  return base.split('.').length < 2
    || /^(co|com|net|org|gov|edu|ac|or|ne|go)\.[a-z]{2}$/.test(base)
    || SHARED_HOSTING_SUFFIXES.some((suffix) => base === suffix || base.endsWith(`.${suffix}`));
}

function matches(hostname, pattern) {
  const p = String(pattern).toLowerCase();
  if (p.startsWith('*.')) {
    return !isBroadWildcard(p.slice(2))
      && hostname.endsWith(p.slice(1)) && hostname.length > p.length - 1;
  }
  return hostname === p;
}

export function isAllowedUrl(url, egressHosts) {
  if (url.protocol !== 'https:' || url.port || url.username || url.password) {
    return false;
  }
  if (isIpLiteral(url.hostname) || isReserved(url.hostname)) {
    return false;
  }
  return (egressHosts ?? []).find((pattern) => matches(url.hostname, pattern)) ?? false;
}
