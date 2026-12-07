# Third-Party Notices

This file records third-party software and assets associated with FreeCell
Zobrist Solver.

## Assets distributed with the application

The production build includes the following bundled fonts:

| Font | Copyright notice | License |
| --- | --- | --- |
| DM Sans | Copyright 2014 The DM Sans Project Authors | SIL Open Font License 1.1 |
| DM Mono | Copyright 2020 The DM Mono Project Authors | SIL Open Font License 1.1 |
| Playfair Display | Copyright 2017 The Playfair Display Project Authors, with Reserved Font Name "Playfair Display" | SIL Open Font License 1.1 |

The complete copyright notices and SIL Open Font License 1.1 text are in
[`public/fonts/OFL.txt`](public/fonts/OFL.txt). Vite copies that file to
`dist/fonts/OFL.txt` in production builds. The fonts remain licensed under the
SIL Open Font License 1.1 and are not relicensed under this project's MIT
license.

## Development dependencies

The application has no npm runtime dependencies. The packages below are direct
development dependencies from `package.json`, with the versions locked in
`package-lock.json`. They are used to compile, test, or benchmark the project
locally. They are not distributed as part of the GitHub Pages site, and
`node_modules` is not published.

| Package | Locked version | SPDX license | Purpose |
| --- | ---: | --- | --- |
| `@types/node` | 26.6.11 | MIT | TypeScript declarations for Node.js APIs |
| `@types/pngjs` | 6.0.5 | MIT | TypeScript declarations for `pngjs` |
| `jpeg-js` | 0.4.4 | BSD-3-Clause | JPEG processing for screenshot-recognition benchmarks |
| `pngjs` | 7.0.0 | MIT | PNG processing for screenshot-recognition benchmarks |
| `tsx` | 4.23.15 | MIT | TypeScript script execution |
| `typescript` | 5.9.3 | Apache-2.0 | TypeScript compiler |
| `vite` | 7.3.8 | MIT | Development server and production bundler |
| `vitest` | 4.1.12 | MIT | Test runner |

Each dependency's full license text is available in its package directory
under `node_modules/<package>/`. Transitive dependencies are also development
tooling only and are likewise excluded from the published site.
