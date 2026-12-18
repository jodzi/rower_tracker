import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist', 'coverage', 'node_modules'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.ts'],
    languageOptions: {
      globals: globals.browser,
    },
    rules: {
      'no-restricted-properties': [
        'error',
        {
          property: 'innerHTML',
          message: 'Do not use innerHTML; use document.createElement and textContent.',
        },
        {
          property: 'outerHTML',
          message: 'Do not use outerHTML; use safe DOM APIs.',
        },
        {
          property: 'insertAdjacentHTML',
          message: 'Do not use insertAdjacentHTML; use safe DOM APIs.',
        },
      ],
    },
  },
  {
    files: ['tests/**/*.ts'],
    languageOptions: {
      globals: globals.node,
    },
  },
);
