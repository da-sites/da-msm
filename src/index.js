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
import { Router } from './router/Router.js';
import contentHandler from './content/handler.js';
import { RequestInfo } from './support/RequestInfo.js';
import { createContext } from './support/context.js';
import catchAll from './wrappers/catch-all.js';

/**
 * Name selector for routes: the literal segments joined, e.g. `/:org/:site/*` has no name.
 */
const nameSelector = (segs) => segs
  .filter((seg) => seg !== '*' && !seg.startsWith(':'))
  .join('-') || 'content';

/**
 * Routes are matched literal-first, so register specific routes (e.g. `/egress`) here and
 * they take precedence over the `/:org/:site/*` content route.
 */
export const router = new Router(nameSelector)
  .add('/:org/:site', contentHandler)
  .add('/:org/:site/*', contentHandler);

/**
 * Main entry point.
 *
 * @param {Request} request request
 * @param {object} context context
 * @returns {Promise<Response>} response
 */
async function run(request, context) {
  const { pathname } = new URL(request.url);
  const { handler, variables } = router.match(pathname, context.data) ?? {};
  if (!handler) {
    return new Response('Not found', { status: 404 });
  }
  return handler(context, RequestInfo.create(request, variables));
}

export const main = catchAll(run);

export default {
  fetch: (request, env, execCtx) => main(request, createContext(request, env, execCtx)),
};
