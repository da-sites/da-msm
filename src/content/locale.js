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

function normalizeFolder(value) {
  const trimmed = String(value).trim().replace(/\/+$/, '');
  if (!trimmed) {
    return '/';
  }
  return trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
}

export function isInFolder(path, folder) {
  return folder === '/' || path === folder || path.startsWith(`${folder}/`);
}

function configError(message, statusCode) {
  return Object.assign(new Error(message), { statusCode });
}

/**
 * Loads the `msm-locales` rows from the site's DA config, with the caller's credentials and
 * without caching, so the result never depends on who asked before. A site without a config
 * (404) has no locales. A config the caller can't read fails: a 401 stays 401, so a missing
 * `x-content-source-authorization` shows as such; anything else that can't be read is 424,
 * and a config that isn't a valid sheet is 422.
 *
 * @returns {Promise<object[]>} raw rows
 */
export async function getLocales(context, org, site, headers) {
  const { env } = context;
  const configHeaders = new Headers(headers);
  configHeaders.delete('If-None-Match');
  configHeaders.delete('If-Modified-Since');
  const resp = await fetch(`${env.ADMIN_ORIGIN}/config/${org}/${site}/`, { headers: configHeaders })
    .catch(() => null);
  if (resp?.status === 404) {
    resp.body?.cancel();
    return [];
  }
  if (!resp?.ok) {
    resp?.body?.cancel();
    const status = resp?.status ?? 'network error';
    throw configError(`site config can't be read (${status})`, status === 401 ? 401 : 424);
  }
  const text = await resp.text().catch(() => null);
  if (text === null) {
    throw configError('site config can\'t be read (body)', 424);
  }
  let config;
  try {
    config = JSON.parse(text);
  } catch {
    throw configError('site config is not valid JSON', 422);
  }
  // A config with only this sheet is saved as a single sheet, not a multi-sheet workbook.
  const sheet = config?.[':sheetname'] === 'msm-locales' ? config : config?.['msm-locales'];
  if (sheet === undefined) {
    return [];
  }
  if (!Array.isArray(sheet?.data)) {
    throw configError('site config: msm-locales is not a valid sheet', 422);
  }
  return sheet.data;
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
