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
export const MERGE_PATH_RE = /^\/(redirects)(\.json)?$/;

export function mergeRows(baseRows, satelliteRows) {
  if (!baseRows?.length) {
    return satelliteRows || [];
  }
  if (!satelliteRows?.length) {
    return baseRows;
  }

  const keyProp = Object.keys(baseRows[0])[0];
  const merged = new Map();
  for (const row of baseRows) {
    merged.set(row[keyProp], row);
  }
  for (const row of satelliteRows) {
    merged.set(row[keyProp], row);
  }
  return [...merged.values()];
}

export function mergeSheetJson(baseJson, satelliteJson) {
  if (!baseJson) {
    return satelliteJson;
  }
  if (!satelliteJson) {
    return baseJson;
  }

  const data = mergeRows(baseJson.data, satelliteJson.data);
  return {
    ...baseJson, total: data.length, limit: data.length, offset: 0, data,
  };
}

export function mergeChain(results) {
  let merged = null;
  for (let i = results.length - 1; i >= 0; i -= 1) {
    merged = mergeSheetJson(merged, results[i]);
  }
  return merged;
}
