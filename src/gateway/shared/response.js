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
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Max-Age': '86400',
};

export function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json', ...headers },
  });
}

export function noContent() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export function errorResponse(status, error, message, headers) {
  return json({ error, message }, status, headers);
}

export class GatewayError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function gatewayRoute(methods) {
  const allow = [...Object.keys(methods), 'OPTIONS'].join(', ');
  return async (context, info) => {
    const { method } = info.request;
    if (method === 'OPTIONS') {
      return noContent();
    }
    const handler = Object.hasOwn(methods, method) && methods[method];
    if (!handler) {
      return errorResponse(405, 'method-not-allowed', `${method} is not allowed`, { Allow: allow });
    }
    try {
      return await handler(context, info);
    } catch (e) {
      if (e instanceof GatewayError) {
        return errorResponse(e.status, e.code, e.message);
      }
      context.log.error(`unhandled gateway error: ${method} ${new URL(info.request.url).pathname}`, e);
      return errorResponse(500, 'internal-error', 'internal error');
    }
  };
}
