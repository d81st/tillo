// Проверка кода модулей (ESLint): у modules/ нет своего package.json, поэтому проверки apps/hub и apps/desk сюда не
// заглядывают. Правила — те же: серверная часть (*.ts) — как у сервера, экраны (*.solid.tsx) — как у экранов Solid.
// Типы берутся из проектов приложений: серверные файлы входят в apps/hub/tsconfig.json, экраны — в apps/desk/tsconfig.json.
import js from '@eslint/js';
import solid from 'eslint-plugin-solid/configs/typescript';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['**/node_modules/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      parserOptions: { project: ['../apps/hub/tsconfig.json', '../apps/desk/tsconfig.json'], tsconfigRootDir: import.meta.dirname },
    },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      '@typescript-eslint/no-floating-promises': ['error', { allowForKnownSafeCalls: [{ from: 'package', package: 'node:test', name: ['test', 'describe', 'it', 'before', 'after', 'beforeEach', 'afterEach'] }] }],
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { arguments: false, attributes: false, properties: false } }],
      '@typescript-eslint/await-thenable': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  { files: ['**/*.ts'], languageOptions: { globals: globals.node } },
  {
    files: ['**/*.solid.tsx'],
    ...solid,
    languageOptions: { ...solid.languageOptions, globals: globals.browser },
    // Как у экранов (apps/desk/eslint.config.mjs): правило реактивности не понимает наши хуки — до Solid 2
    rules: { ...solid.rules, 'solid/reactivity': 'off' },
  },
  { files: ['**/*.mjs'], ...tseslint.configs.disableTypeChecked, languageOptions: { ...tseslint.configs.disableTypeChecked.languageOptions, globals: globals.node } },
);
