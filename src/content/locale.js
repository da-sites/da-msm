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

/**
 * Finds the `msm-locales` row that owns a path of a site: the longest whole-folder match.
 *
 * @param {object[]} rows raw `msm-locales` rows
 * @param {string} site requested site
 * @param {string} path requested path
 * @returns {object|null} `{ locale, placeholders, linksFrom, folders }`, or null
 */
export function findLocale(rows, site, path) {
  const own = (Array.isArray(rows) ? rows : [])
    .filter((row) => row?.site === site && String(row.locale ?? '').trim())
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
