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
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import config from '../cloudflare.config.ts';

const DEV_CONNECTORS = new URL('../connectors.dev.json', import.meta.url);
const MODES = [undefined, 'production', 'dev', 'Dev', 'staging'];
const COMMANDS = ['dev', 'build', 'deploy'];

function evaluate(mode, isPreview, command) {
  const argv = process.argv.slice();
  process.argv[2] = command;
  try {
    const { worker } = config({ mode, isPreview });
    const bindingValue = (key) => worker.env[key]?.value;
    return { worker, bindingValue };
  } finally {
    process.argv = argv;
  }
}

describe('cloudflare config', () => {
  MODES.forEach((mode) => [false, true].forEach((isPreview) => COMMANDS.forEach((command) => {
    const label = `mode ${mode} preview ${isPreview} command ${command}`;
    if (mode === 'dev' && (isPreview || command !== 'dev')) {
      it(`refuses ${label}`, () => {
        assert.throws(() => evaluate(mode, isPreview, command), /dev mode is local only/);
      });
      return;
    }
    it(`evaluates ${label}`, () => {
      const { worker, bindingValue } = evaluate(mode, isPreview, command);
      assert.equal(worker.name, mode === 'dev' ? 'da-msm-dev' : 'da-msm');
      assert.equal(bindingValue('ALLOW_CONNECTOR_URLS'), mode === 'dev' ? 'true' : undefined);
      const connectors = bindingValue('CONNECTORS');
      if (mode === 'dev') {
        const expected = existsSync(DEV_CONNECTORS) ? JSON.parse(readFileSync(DEV_CONNECTORS, 'utf-8')) : null;
        if (expected) {
          assert.deepEqual(connectors, expected);
        } else {
          assert.deepEqual(Object.keys(connectors), ['sample']);
        }
      } else if (isPreview) {
        assert.deepEqual(Object.keys(connectors), ['sample']);
      } else {
        assert.deepEqual(connectors, {});
      }
    });
  })));
});
