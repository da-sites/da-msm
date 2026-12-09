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
import { getSettings } from '../lib/settings.js';

/**
 * Creates the context passed to every handler.
 *
 * @param {Request} request request
 * @param {object} env worker environment bindings and vars
 * @param {object} execCtx worker execution context
 * @returns {object} context
 */
export function createContext(request, env, execCtx) {
  return {
    env,
    execCtx,
    log: console,
    settings: getSettings(env),
    data: Object.fromEntries(new URL(request.url).searchParams),
    attributes: {},
  };
}
