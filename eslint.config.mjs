import nextVitals from 'eslint-config-next/core-web-vitals'

// `next lint` was removed in Next 16; this is the flat config the ESLint CLI
// reads instead. The script only passes `src`, which is what `next lint`
// covered, so generated output and one-off scripts are never linted.
export default [
  ...nextVitals,
  {
    ignores: ['.next/**', 'out/**', 'build/**', 'next-env.d.ts'],
  },
]
