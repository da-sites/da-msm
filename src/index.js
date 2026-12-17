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
import localizeHandler from './localize/handler.js';
import {
  connectors, credential, credentialHealth, credentials, egress,
} from './gateway/index.js';
import { createContext } from './support/context.js';
import catchAll from './wrappers/catch-all.js';

/**
 * Routes match in registration order, so register specific routes (e.g. `/gateway/egress`)
 * before the `/:org/:site/*` content route.
 * The `/gateway/*` and `/localize/*` routes shadow content for orgs named `gateway` and `localize`.
 */
export const router = new Router()
  .add('/localize/:org/:site/*', localizeHandler)
  .add('/gateway/connectors', connectors)
  .add('/gateway/credentials', credentials)
  .add('/gateway/credentials/:id', credential)
  .add('/gateway/credential-health', credentialHealth)
  .add('/gateway/egress', egress)
  .add('/:org/:site/*', contentHandler);

/**
 * Main entry point.
 *
 * @param {Request} request request
 * @param {object} context context
 * @returns {Promise<Response>} response
 */
async function run(request, context) {
  const url = new URL(request.url);
  const match = router.match(url.pathname);
  if (!match) {
    return new Response('Not found', { status: 404 });
  }
  const search = url.searchParams.toString();
  const info = {
    request,
    ...match.params,
    queryString: search ? `?${search}` : '',
  };
  return match.handler(context, info);
}

export const main = catchAll(run);

export default {
  fetch: (request, env, execCtx) => main(request, createContext(env, execCtx)),
};
