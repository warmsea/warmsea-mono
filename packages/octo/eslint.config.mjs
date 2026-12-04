import tseslint from 'typescript-eslint';

export default [
  {
    ignores: [
      'dist/**',
      '.artifacts/**',
      'test-results/**',
      'playwright-report/**',
    ],
  },
  ...tseslint.configs.recommended,
];
