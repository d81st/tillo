// Проверка кода экранов (ESLint). Правила — о настоящих ошибках: забытый await, правила хуков React, ошибки Solid
// (разобранные props, условный return в компоненте, map вместо For) — то, что проверка типов пропускает.
import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import solid from 'eslint-plugin-solid/configs/typescript';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/** Экраны на Solid: *.solid.tsx, *.solid.ts и общие детали в src/solid (кроме моста island.tsx — он на React) */
const SOLID = ['src/**/*.solid.tsx', 'src/**/*.solid.ts', 'src/solid/**/*.{ts,tsx}'];
const REACT_IN_SOLID = ['src/solid/island.tsx', 'src/solid/page.ts'];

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
      '@typescript-eslint/no-floating-promises': 'error',
      // Асинхронный обработчик в onClick и свойствах окон — привычный приём: ошибки ловит useAction/run
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { arguments: false, attributes: false, properties: false } }],
      '@typescript-eslint/await-thenable': 'error',
      // Параметр, нужный только ради формы вызова (`(_key) => …` у <Show keyed>), — с подчёркиванием
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: SOLID.filter((g) => !g.startsWith('src/solid/')).concat(['src/solid/**/*.solid.tsx', 'src/solid/shared/**', 'src/solid/components/**', 'src/solid/shell.ts']),
    plugins: { 'react-hooks': reactHooks },
    rules: { 'react-hooks/rules-of-hooks': 'error', 'react-hooks/exhaustive-deps': 'error' },
  },
  {
    files: SOLID,
    ignores: REACT_IN_SOLID,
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
