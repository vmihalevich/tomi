import { dirname, relative, resolve } from 'node:path';
import type { KnipConfig } from 'knip';

const root = import.meta.dirname;

export default {
  // index.html → src/main.ts and package.json scripts come from knip's Vite and npm plugins
  entry: [
    // run by hand rather than from package.json: the one-off port from the prototype and the dev tables
    'scripts/*.mjs',
    'src/dev/*.mjs',
  ],
  project: ['src/**/*.{ts,css}', 'scripts/**/*.mjs'],
  // an export also used in its own file is an over-wide surface, not dead code
  ignoreExportsUsedInFile: true,
  ignoreIssues: {
    // written by scripts/extract-data.mjs, not edited by hand
    'src/i18n/locales/*.ts': ['exports', 'types'],
    'src/i18n/langs.ts': ['exports', 'types'],
    'src/config/personas.ts': ['exports', 'types'],
    'src/config/themes.ts': ['exports', 'types'],
    'src/face/emotion-data.ts': ['exports', 'types'],
  },
  compilers: {
    // fonts.css pulls the @fontsource packages in through @import, which knip does not read itself
    css: (text: string) =>
      [...text.matchAll(/@import\s+['"]([^'"]+)['"]/g)].map(([, m]) => `import '${m}';`).join('\n'),
    // The probes load TS modules at run time through Vite (`server.ssrLoadModule('/src/x.ts')`),
    // which knip cannot follow. Rewritten into import(), the members they read count as used, so
    // a new probe read needs no entry here.
    mjs: (text: string, file: string) =>
      text.replace(/server\.ssrLoadModule\(\s*'(\/src\/[^']+)'\s*\)/g, (_, path: string) => {
        const rel = relative(dirname(file), resolve(root, `.${path}`)).replaceAll('\\', '/');
        return `import('${rel.startsWith('.') ? rel : `./${rel}`}')`;
      }),
  },
} satisfies KnipConfig;
