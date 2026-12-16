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
const tokens = new Map();

function fetchToken(key, load, previous) {
  const pending = load(previous);
  const entry = { pending };
  tokens.set(key, entry);
  pending.then((token) => {
    if (tokens.get(key) !== entry) {
      return;
    }
    if (token.expiresAt) {
      entry.token = token;
    } else {
      tokens.delete(key);
    }
  }, () => {
    if (tokens.get(key) === entry) {
      tokens.delete(key);
    }
  });
  return pending;
}

/**
 * Returns a token for `key`, sharing a pending `load(previous)` with parallel callers.
 */
export async function obtain(key, load, deadline) {
  const entry = tokens.get(key);
  const shared = entry && !entry.token;
  const pending = shared ? entry.pending : fetchToken(key, load, entry?.token);
  try {
    return await pending;
  } catch (e) {
    if (!shared || e.code !== 'vendor-timeout' || Date.now() >= deadline) {
      throw e;
    }
    return obtain(key, load, deadline);
  }
}

export function cachedToken(key) {
  const token = tokens.get(key)?.token;
  return token && token.expiresAt > Date.now() ? token : null;
}

export function forget(key, token) {
  if (tokens.get(key)?.token === token) {
    tokens.delete(key);
  }
}

export function clearTokenCache() {
  tokens.clear();
}
