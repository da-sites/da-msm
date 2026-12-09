export const MERGE_PATH_RE = /^\/(redirects)(\.json)?$/;

export function mergeRows(baseRows, satelliteRows) {
  if (!baseRows?.length) return satelliteRows || [];
  if (!satelliteRows?.length) return baseRows || [];

  const keyProp = Object.keys(baseRows[0])[0];
  const merged = new Map();
  for (const row of baseRows) merged.set(row[keyProp], row);
  for (const row of satelliteRows) merged.set(row[keyProp], row);
  return [...merged.values()];
}

export function mergeSheetJson(baseJson, satelliteJson) {
  if (!baseJson) return satelliteJson;
  if (!satelliteJson) return baseJson;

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
