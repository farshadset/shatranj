import nextVitals from 'eslint-config-next/core-web-vitals'

// `next lint` was removed in Next 16; this is the flat config the ESLint CLI
// reads instead. The script only passes `src`, which is what `next lint`
// covered, so generated output and one-off scripts are never linted.
//
// eslint-config-next@16 brings eslint-plugin-react-hooks v7, whose new
// recommended rules flag patterns this codebase already uses (mostly
// setState in a mount effect to restore localStorage state). They are kept as
// warnings for now so the upgrade does not hide them, and can be tightened one
// component at a time instead of changing render behaviour in bulk.
export default [
  ...nextVitals,
  {
    ignores: ['.next/**', 'out/**', 'build/**', 'next-env.d.ts'],
  },
  {
    rules: {
      'react-hooks/set-state-in-effect': 'warn',
      'react-hooks/refs': 'warn',
      'react-hooks/preserve-manual-memoization': 'warn',
      'react-hooks/purity': 'warn',
      'react-hooks/immutability': 'warn',
      'react-hooks/use-memo': 'warn',
    },
  },
]
