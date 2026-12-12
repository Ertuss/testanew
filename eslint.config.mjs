import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/node_modules/**',
      'extensions/**',
      '.anew-dev/**',
      'coverage/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['packages/shared/src/**/*.ts'],
    languageOptions: {
      globals: {},
    },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['three', 'three/*', 'ws', 'ws/*', 'node:*', '*apps/client*', '*apps/server*'],
              message: 'packages/shared saf TypeScript olmalıdır (docs/architecture.md Yasak 1).',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/server/src/**/*.ts', 'apps/server/tests/**/*.ts', 'tests/**/*.ts'],
    languageOptions: {
      globals: globals.node,
    },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['three', 'three/*', '*apps/client*'],
              message: 'apps/server istemci modüllerine bağımlı olamaz (docs/architecture.md Yasak 2).',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/server/src/sim/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['ws', 'ws/*', 'node:http', 'node:https', 'node:net', 'three', 'three/*', '*apps/client*'],
              message: 'Sunucu simülasyon çekirdeği ws/HTTP/istemci import edemez (docs/architecture.md Yasak 3).',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/client/src/**/*.ts'],
    languageOptions: {
      globals: globals.browser,
    },
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['ws', 'ws/*', 'node:*', '*apps/server*'],
              message: 'apps/client sunucu modüllerine bağımlı olamaz (docs/architecture.md Yasak 2).',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['apps/client/src/ui/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['three', 'three/*', '../scene*', './scene*', 'ws', 'ws/*', 'node:*', '*apps/server*'],
              message: 'HUD/lobi UI katmanı Three.js veya sahne katmanını import edemez (docs/architecture.md Yasak 4).',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['**/*.ts', '**/*.mjs'],
    rules: {
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_' },
      ],
    },
  },
);
