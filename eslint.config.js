import js from '@eslint/js';
import astro from 'eslint-plugin-astro';
import prettier from 'eslint-config-prettier';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

const unusedVarsOptions = {
  argsIgnorePattern: '^_',
  varsIgnorePattern: '^_',
  caughtErrorsIgnorePattern: '^_',
};

const scriptFiles = [
  'src/**/*.{js,mjs,cjs,jsx,ts,tsx}',
  'e2e/**/*.{js,mjs,cjs,ts}',
  '*.config.{js,mjs,cjs,ts}',
];

export default defineConfig(
  {
    ignores: ['dist/', '.astro/', '.claude/'],
  },

  js.configs.recommended,

  {
    files: scriptFiles,
    extends: [tseslint.configs.recommended],
    languageOptions: {
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', unusedVarsOptions],
    },
  },

  ...astro.configs['flat/recommended'],
  ...astro.configs['flat/jsx-a11y-recommended'],

  {
    files: ['**/*.astro'],
    languageOptions: {
      parserOptions: { parser: tseslint.parser },
    },
  },

  // TypeScript rules for .astro frontmatter and client <script> blocks.
  {
    files: ['**/*.astro', '**/*.astro/*.ts'],
    plugins: { '@typescript-eslint': tseslint.plugin },
    rules: {
      // The core rules misread TypeScript syntax; `astro check` covers undefined names.
      'no-undef': 'off',
      'no-unused-vars': 'off',
      '@typescript-eslint/no-unused-vars': ['error', unusedVarsOptions],
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },

  prettier,
);
