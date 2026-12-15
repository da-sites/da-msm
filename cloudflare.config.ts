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

export default defineConfig((ctx) => {
  switch (ctx.mode) {
    case 'stage': {
      return {
        worker: {
          ...worker,
          name: 'da-msm-stage',
          env: {
            CONTENT_ORIGIN: bindings.text('https://stage-content.da.live'),
            ADMIN_ORIGIN: bindings.text('https://stage-admin.da.live'),
            CONNECTORS: bindings.json({
              sample: {
                version: '1.0.0',
                integrity: 'sha384-YkSnem/1c66adKoI2Wmbsa/JIslfmt9PvWc3+HfeG+fZU1dRPKmRnHTJUa0arNHx',
              },
            }),
          },
        },
      };
    }
    default: {
      return {
        worker: {
          ...worker,
          name: 'da-msm',
          env: {
            CONTENT_ORIGIN: bindings.text('https://content.da.live'),
            ADMIN_ORIGIN: bindings.text('https://admin.da.live'),
            MSM_CONFIG_TTL_SECONDS: bindings.text('300'),
            RESOLVED_CACHE_TTL_SECONDS: bindings.text('300'),
            MAX_INHERITANCE_DEPTH: bindings.text('6'),
            CONNECTORS: bindings.json({}),
          },
        },
      };
    }
  }
});
