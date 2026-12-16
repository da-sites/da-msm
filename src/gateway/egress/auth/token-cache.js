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
export const MAX_ENTRIES = 1000;
const tokens = new Map();

function isPending(entry) {
  return !entry.token && entry.deadline > Date.now();
}

function evict(keep) {
  for (const [key, entry] of tokens) {
    if (key !== keep && !isPending(entry)) {
      tokens.delete(key);
      return;
    }
  }
}

function fetchToken(key, load, previous, deadline, keepAlive) {
  const pending = load(previous);
  const entry = { pending, deadline };
  tokens.delete(key);
  tokens.set(key, entry);
  if (tokens.size > MAX_ENTRIES) {
    evict(key);
  }
  keepAlive?.(pending.then(() => {}, () => {}));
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
 * Returns a token for `key`, sharing a pending `load(previous)` with parallel callers. A
 * pending sign-in past the deadline of the request that started it is replaced.
 */
export async function obtain(key, load, deadline, keepAlive) {
  const entry = tokens.get(key);
  const shared = entry && isPending(entry);
  const pending = shared
    ? entry.pending : fetchToken(key, load, entry?.token, deadline, keepAlive);
  try {
    return await pending;
  } catch (e) {
    if (!shared || e.code !== 'vendor-timeout' || Date.now() >= deadline) {
      throw e;
    }
    return obtain(key, load, deadline, keepAlive);
  }
}

export function cachedToken(key) {
  const token = tokens.get(key)?.token;
  if (!token) {
    return null;
  }
  if (token.expiresAt > Date.now()) {
    return token;
  }
  if (!token.refreshToken) {
    tokens.delete(key);
  }
  return null;
}

export function forget(key, token) {
  if (tokens.get(key)?.token === token) {
    tokens.delete(key);
  }
}

export function clearTokenCache() {
  tokens.clear();
}
