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
import { existsSync, readFileSync } from 'node:fs';
import { bindings, defineConfig } from 'cf/config';

const worker = {
  compatibilityDate: '2024-01-01',
  entrypoint: 'src/index.js',
  observability: {
    logs: {
      enabled: true,
      invocationLogs: false,
    },
  },
};

const previewConnectors = {
  sample: {
    version: '1.0.0',
    integrity: 'sha384-YkSnem/1c66adKoI2Wmbsa/JIslfmt9PvWc3+HfeG+fZU1dRPKmRnHTJUa0arNHx',
  },
};

const PREVIEW_CREDENTIALS = '9d9a460ac38643689d0de3b98c863f9a';

const DEV_CONNECTORS = new URL('./connectors.dev.json', import.meta.url);

function connectors(ctx) {
  if (ctx.mode !== 'dev') {
    return ctx.isPreview ? previewConnectors : {};
  }
  return existsSync(DEV_CONNECTORS)
    ? JSON.parse(readFileSync(DEV_CONNECTORS, 'utf-8'))
    : previewConnectors;
}

function assertLocalOnly(ctx) {
  if (ctx.mode === 'dev' && (ctx.isPreview || process.argv[2] !== 'dev')) {
    throw new Error('dev mode is local only; use npm run dev');
  }
}

export default defineConfig((ctx) => {
  assertLocalOnly(ctx);
  return {
    worker: {
      ...worker,
      name: ctx.mode === 'dev' ? 'da-msm-dev' : 'da-msm',
      env: {
        CONTENT_ORIGIN: bindings.text('https://content.da.live'),
        ADMIN_ORIGIN: bindings.text('https://admin.da.live'),
        AEM_ADMIN_ORIGIN: bindings.text('https://admin.hlx.page'),
        AEM_API_ORIGIN: bindings.text('https://api.aem.live'),
        CREDENTIALS: ctx.isPreview ? bindings.kv({ id: PREVIEW_CREDENTIALS }) : bindings.kv(),
        MSM_CONFIG_TTL_SECONDS: bindings.text('300'),
        RESOLVED_CACHE_TTL_SECONDS: bindings.text('300'),
        MAX_INHERITANCE_DEPTH: bindings.text('6'),
        CONNECTORS: bindings.json(connectors(ctx)),
        ALLOW_CONNECTOR_URLS: ctx.mode === 'dev' && bindings.text('true'),
      },
    },
  };
});
