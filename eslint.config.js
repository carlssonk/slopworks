import slop from 'eslint-plugin-slop'
import ts from 'typescript-eslint'

export default [
  {
    files: ['{cloud,runner,server,src,tests}/**/*.{ts,tsx}', 'vite.config.ts'],
    languageOptions: { parser: ts.parser, parserOptions: { projectService: true } },
    plugins: { slop, '@typescript-eslint': ts.plugin },
    rules: {
      'slop/no-chained-type-assertions': 'error',
      'slop/no-static-only-class': 'error',
      'slop/max-comment-length': 'error',
      'slop/no-jargon': 'error',
      'slop/no-trivial-functions': 'error',
      'slop/no-trivial-type-aliases': 'error',
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unnecessary-type-assertion': 'error',
      '@typescript-eslint/switch-exhaustiveness-check': 'error',
      '@typescript-eslint/no-unnecessary-boolean-literal-compare': 'error',
      '@typescript-eslint/no-redundant-type-constituents': 'error',
      '@typescript-eslint/no-duplicate-type-constituents': 'error',
      '@typescript-eslint/no-unnecessary-type-arguments': 'error',
      '@typescript-eslint/no-unnecessary-type-parameters': 'error',
      'no-duplicate-imports': 'error',
      'no-constant-binary-expression': 'error',
      'no-constant-condition': 'error',
      'no-unreachable-loop': 'error',
      'no-useless-assignment': 'error',
      'no-else-return': 'error',
      'no-dupe-else-if': 'error',
      'no-unreachable': 'error',
      'no-unneeded-ternary': 'error',
      'no-useless-return': 'error',
      'no-useless-catch': 'error',
    },
  },
  {
    files: ['{cloud,runner,server,src}/**/*.{ts,tsx}'],
    rules: {
      complexity: ['error', { max: 64, variant: 'modified' }],
      '@typescript-eslint/no-unsafe-assignment': 'error',
      '@typescript-eslint/no-unsafe-argument': 'error',
      '@typescript-eslint/no-unsafe-call': 'error',
      '@typescript-eslint/no-unsafe-member-access': 'error',
      '@typescript-eslint/no-unsafe-return': 'error',
    },
  },
]
