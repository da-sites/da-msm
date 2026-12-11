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
import { mergeChain } from '../inheritance/merge.js';

const TOKEN = /\{\{\s*([A-Za-z][\w.-]*)\s*\}\}|%7B%7B(?:%20|\s)*([A-Za-z][\w.-]*)(?:%20|\s)*%7D%7D/gi;

export function hasTokens(content) {
  return /\{\{|%7B%7B/i.test(content);
}

async function fetchSheet(url, headers) {
  const { pathname } = new URL(url);
  const resp = await fetch(url, { method: 'GET', headers, redirect: 'manual' })
    .catch(() => null);
  if (resp?.status === 404) {
    return null;
  }
  if (!resp?.ok) {
    resp?.body?.cancel();
    const reason = resp?.status ?? 'network error';
    throw Object.assign(new Error(`placeholders ${pathname} could not be loaded (${reason})`), { statusCode: 502 });
  }
  try {
    const json = await resp.json();
    const sheet = json[':type'] === 'multi-sheet' ? json[json[':names']?.[0]] : json;
    if (!Array.isArray(sheet?.data)) {
      throw new Error('no rows');
    }
    return {
      data: sheet.data.map((row) => ({
        key: String(row?.Key ?? row?.key ?? '').trim(),
        value: String(row?.Text ?? row?.text ?? row?.Value ?? row?.value ?? ''),
      })).filter((row) => row.key),
    };
  } catch {
    throw Object.assign(new Error(`placeholders ${pathname} are not a valid sheet`), { statusCode: 502 });
  }
}

/**
 * Loads a locale's placeholders from the site and its ancestors. The nearest site wins.
 * If `required` is set (the sheet path was configured), no site having the sheet is an error.
 *
 * @returns {Promise<Map<string, string>>} values by key
 */
export async function loadPlaceholders(context, info, sites, sheetPath, headers, required) {
  const { env } = context;
  const { org } = info;
  const sheets = await Promise.all(
    sites.map((s) => fetchSheet(`${env.CONTENT_ORIGIN}/${org}/${s}${sheetPath}`, headers)),
  );
  if (required && sheets.every((sheet) => !sheet)) {
    throw Object.assign(new Error(`placeholders sheet ${sheetPath} not found`), { statusCode: 422 });
  }
  return new Map((mergeChain(sheets)?.data ?? []).map(({ key, value }) => [key, value]));
}

const escapeHtml = (value) => value
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

function replaceTokens(text, values, escape) {
  let unresolved = 0;
  const content = text.replace(TOKEN, (match, key, encodedKey) => {
    const value = values.get(key ?? encodedKey);
    if (value === undefined) {
      unresolved += 1;
      return match;
    }
    return escape ? escapeHtml(value) : value;
  });
  return { content, unresolved };
}

/**
 * Replaces `{{key}}` and URL-encoded `%7B%7Bkey%7D%7D` anywhere in HTML. Values are
 * HTML-escaped so they can't break the markup; unknown keys are left as they are.
 *
 * @returns {{content: string, unresolved: number}} result
 */
export function replaceInHtml(html, values) {
  return replaceTokens(html, values, true);
}

/**
 * Replaces placeholders in the string values of a JSON sheet. Keys and `:` properties are kept.
 *
 * @returns {{content: string, unresolved: number}|null} result, or null if not JSON
 */
export function replaceInJson(text, values) {
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  let unresolved = 0;
  const walk = (value) => {
    if (typeof value === 'string') {
      const replaced = replaceTokens(value, values, false);
      unresolved += replaced.unresolved;
      return replaced.content;
    }
    if (Array.isArray(value)) {
      return value.map(walk);
    }
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value)
        .map(([key, child]) => [key, key.startsWith(':') ? child : walk(child)]));
    }
    return value;
  };
  return { content: JSON.stringify(walk(json)), unresolved };
}
