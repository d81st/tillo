// Проверка кода сервера (ESLint). Правила — о настоящих ошибках, а не о стиле: ESLint ловит то, что проверка типов
// пропускает — забытый await, обещание в обработчике, неиспользуемый код, ошибку без причины.
import js from '@eslint/js';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['dist/**', 'public/**', 'node_modules/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      globals: globals.node,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    linterOptions: { reportUnusedDisableDirectives: 'error' },
    rules: {
      // Забытый await: запрос в базу или письмо «в никуда», ошибка теряется. test/describe из node:test — можно без await
      '@typescript-eslint/no-floating-promises': ['error', { allowForKnownSafeCalls: [{ from: 'package', package: 'node:test', name: ['test', 'describe', 'it', 'before', 'after', 'beforeEach', 'afterEach'] }] }],
      // Обещание там, где ждут обычную функцию (обработчик события) — ошибка не дойдёт до обработчика ошибок
      '@typescript-eslint/no-misused-promises': ['error', { checksVoidReturn: { arguments: false } }],
      '@typescript-eslint/await-thenable': 'error',
    },
  },
  {
    // Тесты разбирают ответы API без описанных типов
    files: ['**/*.test.ts', 'src/**/*.testkit.ts', 'src/api-tests/**/*.ts'],
    rules: { '@typescript-eslint/no-explicit-any': 'off' },
  },
  {
    // Скрипты и сам этот файл — простой JavaScript, без проверки по типам
    files: ['**/*.mjs', '**/*.js'],
    ...tseslint.configs.disableTypeChecked,
  },
);
