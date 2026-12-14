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
const SHEET_PATH = /^(\/(?!\.)[\w.-]+)*\/(?!\.)[\w.-]+\.json$/;
const localesCache = new Map();

export function clearLocalesCache() {
  localesCache.clear();
}

function normalizeFolder(value) {
  const trimmed = String(value).trim().replace(/\/+$/, '');
  if (!trimmed) {
    return '/';
  }
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

// Drops expired entries whenever one is added, so names that are requested once don't stay
// in memory for the life of the worker.
function remember(key, rows, ttlMs) {
  const now = Date.now();
  for (const [cachedKey, { ts }] of localesCache) {
    if (now - ts >= ttlMs) {
      localesCache.delete(cachedKey);
    }
  }
  localesCache.set(key, { rows, ts: now });
}

export function isInFolder(path, folder) {
  return folder === '/' || path === folder || path.startsWith(`${folder}/`);
}

/**
 * Loads the `msm-locales` rows from the site's DA config. A missing config (404) means no
 * locales and is cached like a real one; a config the caller can't read (401/403) also means
 * no locales but isn't cached, because it depends on who is asking.
 *
 * @returns {Promise<object[]>} raw rows
 */
export async function getLocales(context, org, site, headers) {
  const { env, settings } = context;
  const key = `${org}/${site}`;
  const cached = localesCache.get(key);
  if (cached && Date.now() - cached.ts < settings.configTtlMs) {
    return cached.rows;
  }

  const configHeaders = new Headers(headers);
  configHeaders.delete('If-None-Match');
  configHeaders.delete('If-Modified-Since');
  const resp = await fetch(`${env.ADMIN_ORIGIN}/config/${org}/${site}/`, { headers: configHeaders })
    .catch(() => null);
  if (!resp || resp.status === 429 || resp.status >= 500) {
    throw Object.assign(new Error(`site config could not be loaded (${resp?.status ?? 'network error'})`), { statusCode: 502 });
  }
  if (!resp.ok) {
    resp.body?.cancel();
    if (resp.status === 404) {
      remember(key, [], settings.configTtlMs);
    }
    return [];
  }
  const config = await resp.json().catch(() => null);
  // A config with only this sheet is saved as a single sheet, not a multi-sheet workbook.
  const rows = config?.['msm-locales']?.data
    ?? (config?.[':sheetname'] === 'msm-locales' ? config.data : undefined);
  const result = Array.isArray(rows) ? rows : [];
  remember(key, result, settings.configTtlMs);
  return result;
}

/**
 * Finds the `msm-locales` row that owns a path: the longest whole-folder match.
 *
 * @param {object[]} rows raw `msm-locales` rows of the site
 * @param {string} path requested path
 * @returns {object|null} `{ locale, placeholders, placeholdersRequired, linksFrom, folders }`
 */
export function findLocale(rows, path) {
  const own = rows
    .filter((row) => String(row?.locale ?? '').trim())
    .map((row) => ({ ...row, locale: normalizeFolder(row.locale) }));
  const match = own
    .filter((row) => isInFolder(path, row.locale))
    .sort((a, b) => b.locale.length - a.locale.length)[0];
  if (!match) {
    return null;
  }

  const { locale } = match;
  const configured = String(match.placeholders ?? '').trim();
  const placeholders = configured || `${locale === '/' ? '' : locale}/placeholders.json`;
  const linksFrom = String(match['links-from'] ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean)
    .map(normalizeFolder)
    .filter((folder) => folder !== '/' && folder !== locale);

  return {
    locale,
    placeholders: SHEET_PATH.test(placeholders) ? placeholders : null,
    placeholdersRequired: Boolean(configured),
    linksFrom,
    folders: own.map((row) => row.locale),
  };
}
