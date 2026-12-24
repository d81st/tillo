// Проверка кода экранов (ESLint). Правила — о настоящих ошибках: забытый await, ошибки Solid
// (разобранные props, условный return в компоненте, map вместо For) — то, что проверка типов пропускает.
import js from '@eslint/js';
import solid from 'eslint-plugin-solid/configs/typescript';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/** Экраны на Solid: *.solid.tsx, *.solid.ts, общие детали в src/solid и оболочка в src/app */
const SOLID = ['src/**/*.solid.tsx', 'src/**/*.solid.ts', 'src/solid/**/*.{ts,tsx}', 'src/app/**/*.ts'];

export default tseslint.config(
  { ignores: ['dist/**', 'node_modules/**', 'public/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: globals.browser,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      // Забытый await: ошибка запроса теряется молча. Намеренно без ожидания — `void`
      '@typescript-eslint/no-floating-promises': ['error', { allowForKnownSafeCalls: [{ from: 'package', package: 'node:test', name: ['test'] }] }],
      // Асинхронный обработчик в onClick и свойствах окон — привычный приём: ошибки ловит useAction/run
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { arguments: false, attributes: false, properties: false } }],
      '@typescript-eslint/await-thenable': 'error',
      // Параметр, нужный только ради формы вызова (`(_key) => …` у <Show keyed>), — с подчёркиванием
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    files: SOLID,
    ...solid,
    rules: {
      ...solid.rules,
      // Правило реактивности не понимает наши хуки (createLiveQuery принимает функции в объекте настроек) и даёт сотни
      // ложных срабатываний; вернуть, когда перейдём на Solid 2 (у eslint-plugin-solid есть наборы под Solid 2)
      'solid/reactivity': 'off',
    },
  },
  {
    files: ['**/*.mjs', '**/*.js', 'vite.config.ts'],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: { ...tseslint.configs.disableTypeChecked.languageOptions, globals: globals.node },
  },
);
