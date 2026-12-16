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
import { GatewayError } from '../shared/response.js';

export const MAX_BODY = 10 * 1024 * 1024;
export const MAX_ENVELOPE = MAX_BODY + 1024 * 1024;
export const MAX_DEADLINE_MS = 30 * 1000;

export function timeout() {
  return new GatewayError(504, 'vendor-timeout', 'the deadline passed');
}

export function tooLarge(what) {
  return new GatewayError(413, 'payload-too-large', `${what} is larger than 10 MB`);
}

export async function readLimited(stream, limit, what) {
  const chunks = [];
  let size = 0;
  const reader = stream?.getReader();
  const pump = async () => {
    const { done, value } = await reader.read();
    if (done) {
      return;
    }
    size += value.length;
    if (size > limit) {
      reader.cancel().catch(() => {});
      throw tooLarge(what);
    }
    chunks.push(value);
    await pump();
  };
  if (reader) {
    await pump();
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

export async function withDeadline(promise, deadline) {
  let timer;
  const expired = new Promise((_, reject) => {
    timer = setTimeout(() => reject(timeout()), Math.max(deadline - Date.now(), 0));
  });
  try {
    return await Promise.race([promise, expired]);
  } finally {
    clearTimeout(timer);
  }
}
