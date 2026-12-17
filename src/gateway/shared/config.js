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
import { canWrite, readSource } from './backend.js';
import { GatewayError } from './response.js';

export const TRANSLATION_CONFIG = '/.da/loc/config/translation.json';

export async function checkConfigWrite(env, token, org, site) {
  if (!await canWrite(env, token, org, site, TRANSLATION_CONFIG)) {
    throw new GatewayError(403, 'forbidden-config', `no write on ${TRANSLATION_CONFIG} of ${org}/${site}`);
  }
}

export function isName(value) {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9-_]*$/i.test(value);
}

export function rows(sheet, name) {
  if (sheet?.[':type'] === 'sheet') {
    return name === (sheet[':sheetname'] ?? 'data') && Array.isArray(sheet.data) ? sheet.data : [];
  }
  const data = sheet?.[name]?.data;
  return Array.isArray(data) ? data : [];
}

function configError(code, message) {
  return new GatewayError(403, code, message);
}

export async function readTranslationConfig(env, token, org, site) {
  const { status, json } = await readSource(env, token, org, site, TRANSLATION_CONFIG);
  if (status === 403) {
    throw configError('translation-config-unreadable', `cannot read the translation config of ${org}/${site}`);
  }
  if (status === 404) {
    return null;
  }
  const use = rows(json, 'use')[0]?.site?.trim();
  return use ? { use, sheet: json } : { sheet: json };
}

export async function readEffectiveConfig(env, token, org, site) {
  const own = await readTranslationConfig(env, token, org, site);
  if (!own?.use) {
    return own && { site, sheet: own.sheet };
  }
  const { use } = own;
  if (use === site || !isName(use)) {
    throw configError('translation-config-invalid', `${org}/${site} points at an invalid site: ${use}`);
  }
  const target = await readTranslationConfig(env, token, org, use);
  if (!target) {
    throw configError('translation-config-invalid', `${org}/${site} points at ${use}, which has no translation config`);
  }
  if (target.use) {
    throw configError('translation-config-invalid', `${org}/${site} points at ${use}, which points at another site`);
  }
  return { site: use, sheet: target.sheet };
}
