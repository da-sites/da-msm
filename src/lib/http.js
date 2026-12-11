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
export function copyHeaders(request) {
  const headers = new Headers();
  for (const [key, value] of request.headers) {
    headers.set(key, value);
  }
  return headers;
}

export function withHeaders(response, setHeaders) {
  const headers = new Headers(response.headers);
  setHeaders(headers);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export function isHtml(response) {
  const contentType = response.headers.get('Content-Type') || '';
  return contentType.split(';')[0].trim().toLowerCase() === 'text/html';
}

export function isJson(response) {
  const contentType = response.headers.get('Content-Type') || '';
  return contentType.split(';')[0].trim().toLowerCase() === 'application/json';
}

export async function fetchJson(url, opts) {
  const resp = await fetch(url, opts);
  if (!resp.ok) {
    return null;
  }
  try {
    return await resp.json();
  } catch {
    return null;
  }
}
