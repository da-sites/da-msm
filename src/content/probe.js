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
/**
 * Probes all ancestors in parallel and returns the response of the nearest one that is ok.
 *
 * @returns {Promise<Response|null>} winning response, or null
 */
export async function probeAncestors(context, info, ancestors, headers) {
  const { env } = context;
  const { org, path, queryString } = info;
  const probeOpts = { method: 'GET', headers, redirect: 'manual' };
  const results = await Promise.all(
    ancestors.map((ancestor) => fetch(
      `${env.CONTENT_ORIGIN}/${org}/${ancestor}${path}${queryString}`,
      probeOpts,
    ).catch(() => null)),
  );

  const winnerIdx = results.findIndex((r) => r && r.ok);
  results.forEach((r, i) => {
    if (r && i !== winnerIdx) {
      r.body?.cancel();
    }
  });
  return winnerIdx === -1 ? null : results[winnerIdx];
}
