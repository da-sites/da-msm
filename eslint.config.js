import globals from 'globals';
import { defineConfig, globalIgnores } from '@eslint/config-helpers';
import { recommended, source, test } from '@adobe/eslint-config-helix';

export default defineConfig([
  globalIgnores([
    'coverage',
    'dist/*',
    '.wrangler',
    '.thinkrail',
  ]),
  {
    languageOptions: {
      ...recommended.languageOptions,
      globals: {
        ...globals.serviceworker,
        ...globals.es6,
        __rootdir: true,
      },
    },
    rules: {
      'import/prefer-default-export': 0,
      'no-console': 'off',
      'no-param-reassign': 'off',
      curly: ['error', 'multi-line'],
      'header/header': 'off',
    },
    plugins: {
      import: recommended.plugins.import,
    },
    extends: [recommended],
  },
  source,
  test,
]);
