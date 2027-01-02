---
title: Commands
description: Build, lint, format, spellcheck, test, gate and release commands, callable from a script or the CLI.
---

`@mnaoumov/typescript-dev-toolkit` exposes its commands as functions, one module per tool. Each is identified by its import subpath. Import one and call it from a script:

```typescript
import { lint } from '@mnaoumov/typescript-dev-toolkit/linters/auto';

await lint();
```

## Available Commands

### Clean the build folder

```typescript
import { buildClean } from '@mnaoumov/typescript-dev-toolkit/build';
```

Cleans the `dist` folder.

### Compile code

```typescript
import { buildCompile } from '@mnaoumov/typescript-dev-toolkit/build';
```

Checks that the code compiles: Svelte when the project has any, then TypeScript. A project script `build:compile:svelte` or `build:compile:typescript` replaces the matching half.

### Compile TypeScript code

```typescript
import { buildCompileTypeScript } from '@mnaoumov/typescript-dev-toolkit/build';
```

Checks that the TypeScript code compiles. It type-checks the project's own declarations with `skipLibCheck: false` too, so a broken `.d.ts` that ships with a dependency does not fail the build while one of the project's does.

### Compile Svelte code

```typescript
import { buildCompileSvelte } from '@mnaoumov/typescript-dev-toolkit/build';
```

Checks that the Svelte code compiles, by running `svelte-check`.

The project is scanned for `.svelte`, `.svelte.js` and `.svelte.ts` files (ignoring `node_modules`, `dist`, and whatever the `tsconfig.json` `exclude` lists). When there are none, the step is skipped. When there are some, the project must declare `svelte-check` as a dependency, and the step fails with an error naming it otherwise.

### Build templates

```typescript
import { buildTemplates } from '@mnaoumov/typescript-dev-toolkit/build';
```

Copies the `templates` folder to `dist/templates`, stripping a trailing `.template` from each file name (e.g. `eslint.config.mts.template` is copied as `eslint.config.mts`).

### Build a library

```typescript
import {
  buildCleanLibrary,
  buildLibrary,
  buildLibraryTypes,
  generateLibraryExports,
  generateLibraryIndex,
  runBuildSteps
} from '@mnaoumov/typescript-dev-toolkit/library-build';
```

The pipeline every `@mnaoumov` package's `build:*` scripts call: the generated barrels, the declarations, the unbundled CommonJS and ESM output, and the `exports` map of `package.json`. `runBuildSteps` runs, in order, each step the project defines a script for.

`generateLibraryExports` rebuilds the `exports` map from the source folders and throws when it changed, so the change is reviewed and committed. A package that also ships files no source folder builds passes them as `additionalExports`, keyed by subpath, and they go into the map after the generated entries:

<!-- snippet-check: context import { generateLibraryExports } from '@mnaoumov/typescript-dev-toolkit/library-build'; -->
```typescript
await generateLibraryExports({
  additionalExports: {
    './tsconfig/*': './tsconfig/*.json'
  }
});
```

### Format code

```typescript
import { format } from '@mnaoumov/typescript-dev-toolkit/formatters/auto';
```

Formats the code with the formatter the project configures, found from the files at its root, in this order:

1. `dprint.json`: [dprint](https://dprint.dev/).
2. A Prettier configuration (`.prettierrc*`, `prettier.config.*`, or a `prettier` key in `package.json`): [Prettier](https://prettier.io/).
3. `biome.json` or `biome.jsonc`: [Biome](https://biomejs.dev/).

A project with none of them gets dprint. Pass `{ formatter: 'prettier' }` (or `'biome'`, `'dprint'`) to choose one, and `{ rewrite: false }` to check the formatting without changing anything. Each formatter also has a module of its own: `formatters/dprint`, `formatters/prettier` and `formatters/biome`.

When using dprint with the shared ESLint configuration, add these options to the `typescript` section of your project's `dprint.json`:

```json
{
  "typescript": {
    "importDeclaration.sortNamedImports": "maintain",
    "useBraces": "always"
  }
}
```

`useBraces` keeps single-line control-flow bodies compatible with ESLint's required braces. Preserving named-import order lets ESLint sort by local aliases; dprint would otherwise sort by imported names and undo the lint fix. The formatter reads your configuration as given, so updating the toolkit alone does not change these project options.

Prettier and Biome are optional peers, so install the one you use (`npm install --save-dev prettier` or `npm install --save-dev @biomejs/biome`; the shared Biome configuration needs Biome 2.5.0 or later). The package ships a shared configuration for each, written to match the dprint style as closely as the tool allows: single quotes, no trailing commas, semicolons, two-space indentation, parentheses around every arrow parameter, and a 120-column line, because both re-wrap every statement to their line width.

For Prettier, `prettier.config.mjs`:

```javascript
import { getPrettierConfig } from '@mnaoumov/typescript-dev-toolkit/formatters/prettier';

export default {
  ...getPrettierConfig(),
  // Your own options.
};
```

A project with no Prettier configuration at all is formatted with the shared one. Markdown and lockfiles are left alone, as with dprint, and `.gitignore` and `.prettierignore` are honored.

For Biome, `biome.json`:

```json
{
  "extends": ["./node_modules/@mnaoumov/typescript-dev-toolkit/assets/biome.json"]
}
```

A project with no `biome.json` gets that file written on the first run. The shared configuration reads `.gitignore`, so the project must be a git repository.

### Lint code

```typescript
import { lint } from '@mnaoumov/typescript-dev-toolkit/linters/auto';
```

Lints the code with ESLint when the project has an `eslint.config.*` file, with Biome when it has only a `biome.json` or `biome.jsonc`, and with ESLint when it has neither. Pass `{ linter: 'biome' }` or `{ linter: 'eslint' }` to choose one, and `{ shouldFix: true }` to apply the autofixes. A warning fails either linter. With ESLint, so does a deprecated rule that the configuration turns on: the run lists it with its replacement. To keep a preset that turns one on, set that rule to `off` after the preset.

ESLint (`linters/eslint`) reports a run that never finished linting (a rule crash, a broken config or path) as such rather than as findings, because the two need different fixes. The shared ESLint config keeps only the nine `@stylistic` rules a formatter cannot express, and a test checks that they agree with dprint, Prettier and Biome alike, so any of the three can own layout beside it.

The shared configuration requires readonly property references in interfaces and object type aliases. To also prohibit mutation through member arrays, explicitly enable `typescript-dev-toolkit/readonly-member-arrays` at `error` in your ESLint configuration. This separate rule suggests `readonly T[]` for `T[]` and `ReadonlyArray<T>` for the builtin `Array<T>`, including nullable unions and nested object properties. A locally declared `Array` is ignored, and a locally declared `ReadonlyArray` prevents the generic suggestion. Suggestions require review of callers: `push`, indexed writes and passing the value to a mutable-array parameter can stop compiling. There is no automatic fix, and the shared configuration leaves this collection policy off. An intentional mutable collection can carry an explained disable for this rule. This is shallow enforcement of directly written member array types; it does not resolve array aliases or make nested arrays, tuples, method signatures or generic containers immutable.

Biome (`linters/biome`) lints with its recommended rules from the shared `biome.json`, which also turns off `useLiteralKeys` (TypeScript's `noPropertyAccessFromIndexSignature` asks for the opposite) and the unused-variable rules in `.astro`, `.svelte` and `.vue` files, whose markup Biome does not read.

#### The `.env.example` check

Every command wrapped in `wrapCliTask` loads the project's `.env` file, so `lint` ends with a check that the next person to clone the repository can tell what goes in it. It runs after either linter passes, reads the whole project even when `lint` is given a few files, and fails when:

1. no `.gitignore` file covers `.env`;
2. `.env` is tracked by git;
3. the code reads a key that `.env.example` does not name;
4. a key in `.env.example` has no comment directly above it.

A project whose code reads no key of its own needs no `.env.example`. Otherwise it looks like this, with an optional key commented out:

```sh
# The key of the map service, from its account page. Required.
MAP_API_KEY=your-key-here

# Where the export goes. Optional.
# EXPORT_FOLDER=path/to/folder
```

Only files git tracks count, so the check answers the same in CI, where there is no `.env`, as on your machine. A key that stands only in your own `.env` is never reported, a new `.env.example` has to be staged before it counts, and a pattern in `.git/info/exclude` or in your global excludes file does not count as ignoring `.env`. Outside a git repository the check prints a warning and passes.

A key counts as read when a JavaScript or TypeScript file holds `process.env.KEY`, `process.env['KEY']`, `env['KEY']` or `const { KEY } = process.env`. These do not count:

1. a variable the shell, the operating system, CI or a build tool sets, such as `PATH`, `CI` or `GITHUB_TOKEN`;
2. a key the code itself assigns, for a program it starts, or only deletes;
3. a key a workflow in `.github/workflows` sets;
4. a read in a unit test, or in a `.github`, `dist`, `templates` or `test-fixtures` folder. An integration test does count.

A package built on this one, whose own commands read a key, passes it in `envExample`, together with globs of files to leave out:

<!-- snippet-check: context import { lint } from '@mnaoumov/typescript-dev-toolkit/linters/auto'; -->
```typescript
await lint({
  envExample: {
    additionalKeys: { BUILD_FOLDER: 'read by the development build' },
    ignoredPaths: ['vendor/**']
  }
});
```

To skip the check, set `ENV_EXAMPLE=0`. `assertEnvExample` in `@mnaoumov/typescript-dev-toolkit/env-example` runs it on its own.

### Lint Markdown

```typescript
import { lint } from '@mnaoumov/typescript-dev-toolkit/linters/markdownlint';
```

Lints the Markdown with `markdownlint-cli2`, then checks its links with `linkinator`. Pass `{ shouldFix: true }` to apply the autofixes.

To leave some links unchecked for one run, set `LINK_CHECK_SKIP` to a comma-separated list. An entry holding `://` is a URL prefix and skips every link starting with it. Any other entry is a host and skips the links to exactly that host, so `mail.tm` does not skip `docs.mail.tm`. Use it for a host your network blocks, or for a link that only the release you are cutting will publish:

```sh
LINK_CHECK_SKIP=mail.tm,https://github.com/owner/repo/releases/tag/1.2.3 npm run lint:md
```

The documentation site build reads the same variable for its external links. Every skipped link prints a `WARNING` line naming the file, and so does an entry that skipped nothing. Set the variable on the command that needs it, never in `.env`. It is read from `.env` like every other variable, but a skip that stays there lets a link go stale with nothing to report it.

### Spellcheck

```typescript
import { spellcheck } from '@mnaoumov/typescript-dev-toolkit/linters/cspell';
```

Checks the project for spelling errors with `cspell`.

### Find over-exposed declarations

```typescript
import { findOverExposure } from '@mnaoumov/typescript-dev-toolkit/linters/over-exposure';
```

Reports declarations exposed more broadly than their references require: an `export`ed symbol referenced only within its own file, or a `public` / `protected` class member referenced only inside its own class or its subclasses. The analysis is whole-program and type-aware. A declaration carrying a TSDoc comment is treated as intended public API and is never reported.

Pass `shouldFix: true` to tighten every finding that can be tightened safely, and `shouldForce: true` as well to tighten the ones only test files hold wide.

### Test

```typescript
import {
  test,
  testCoverage,
  testWatch
} from '@mnaoumov/typescript-dev-toolkit/test-runners/auto';
```

Runs the test suite once, once with v8 coverage, or in watch mode, with the runner the project configures, found from the files at its root, in this order:

1. `vitest.config.*`: [Vitest](https://vitest.dev/).
2. `jest.config.*`, or a `jest` key in `package.json`: [Jest](https://jestjs.io/).

A project with neither gets Vitest. A `vite.config.*` does not count, since a project can bundle with vite and test with jest. Pass `{ runner: 'jest' }` (or `'vitest'`) to choose one, `{ projects: ['unit-tests'] }` to run some projects only, and `{ minCoverageInPercents: <n> }` to `testCoverage` to fail below that coverage of lines, functions, branches and statements alike. It defaults to `100`, so a script that leaves it out still runs the full gate; `0` turns the gate off. Each runner also has a module of its own: `test-runners/vitest` and `test-runners/jest`. The two read `projects` differently: Vitest also runs each name's `name:*` sub-projects, while jest's `--selectProjects` matches a `displayName` exactly.

The Vitest wrappers honor `BULK_CORES` when it is a positive safe integer. For example, `BULK_CORES=2` caps a run at two workers, while a selected project configured for one worker keeps the entire invocation serial. The cap also respects a smaller inherited `VITEST_MAX_WORKERS` setting. Missing or invalid budgets leave Vitest's ordinary behavior unchanged. In bulk mode the configuration is resolved before the CLI starts, so it loads twice; keep configuration modules free of side effects.

Pass `{ additionalArguments: [...] }` to append further runner CLI arguments after the wrapper's own: file filters, `-t`, `--maxWorkers`, `--reporter` or `--bail`. A script entry point forwards its own arguments that way, so `npm test -- src/foo.test.ts --maxWorkers=2` runs that one file on two workers. An argument naming an option the wrapper sets itself throws instead of being forwarded, because it would not override the wrapper reliably: Vitest adds every `--project` to the wrapper's own, and a later `--coverage.thresholds.lines` would quietly lower the coverage gate. For Vitest those are `--project`, `--coverage` and `--coverage.*`, `--run` and `--watch`; for Jest `--selectProjects`, `--coverage`, `--collectCoverage`, `--coverageThreshold`, `--watch` and `--watchAll`. An explicit `--maxWorkers` replaces the `BULK_CORES` cap, since a CLI limit replaces the environment one.

#### Jest

Jest and ts-jest are optional peers, so install them when you use jest:

```bash
npm install --save-dev jest ts-jest
```

`jest.config.ts`:

```typescript
import { defineJestConfig } from '@mnaoumov/typescript-dev-toolkit/test-runners/jest-config';

export default defineJestConfig({
  // Your own jest options; each one replaces its default.
  testEnvironment: 'jsdom'
});
```

`defineJestConfig` sets:

- the tests: `src/**/*.test.ts`, never under `node_modules` or `dist`, in the `node` environment;
- the ts-jest transform for `.ts`, `.tsx`, `.mts` and `.cts`, with `isolatedModules`, so each file is transpiled on its own without a type check, as Vitest does;
- a `moduleNameMapper` entry that resolves a relative `./foo.js` import onto `./foo.ts`, which a `module: nodenext` project writes, and which TypeScript writes for `./foo.ts` under `rewriteRelativeImportExtensions`;
- v8 coverage over `src/`, without the barrels, the declarations, the tests and the test helpers, into `coverage/`: the same files the Vitest library configuration reports.

Every jest option you pass replaces its default, except `moduleNameMapper`, whose entries are added to the `.js` one. It also takes two options of its own:

- `esm`: whether jest loads the project as ES modules (`extensionsToTreatAsEsm` and ts-jest's `useESM`). It defaults to `true` when `package.json` declares `"type": "module"`.
- `tsJestOptions`: ts-jest options spread over the defaults, e.g. `{ tsconfig: 'tsconfig.test.json' }`. A `tsconfig` given here replaces the `{ isolatedModules: true }` default.

Jest's ESM loader needs Node's `--experimental-vm-modules` flag. The jest runner adds it to `NODE_OPTIONS`, keeping what that variable already holds, by the same `"type": "module"` rule; pass `{ esm: false }` or `{ esm: true }` to override it. `testWatch` runs `jest --watch`, which needs a git or Mercurial repository to find the changed files.

### Mutation testing

```typescript
import { testMutation } from '@mnaoumov/typescript-dev-toolkit/test-runners/stryker';
```

Runs [Stryker](https://stryker-mutator.io/) on demand over Vitest. It is slow, so it never belongs in a commit hook or the branch gate: a full run over a few hundred modules takes about an hour. Pass `{ modulePaths: ['src/foo.ts'] }` to mutate those modules and run only their sibling `*.test.ts` files; with no paths it mutates everything, incrementally. Stryker and its Vitest runner are optional peers, and the runner must be 10.1.1 or later, the first release that matches test names the way Vitest 5 does:

```bash
npm install --save-dev @stryker-mutator/core @stryker-mutator/vitest-runner
```

`stryker.config.mjs`:

```javascript
import { defineStrykerConfig } from '@mnaoumov/typescript-dev-toolkit/test-runners/stryker-config';

export default defineStrykerConfig();
```

`vitest.stryker.config.ts`, a single flattened project Stryker runs its mutants against:

```typescript
import type { ViteUserConfig } from 'vitest/config';

import { getStrykerTestInclude } from '@mnaoumov/typescript-dev-toolkit/test-runners/stryker-config';

const config: ViteUserConfig = {
  test: {
    environment: 'node',
    exclude: ['node_modules', 'dist', 'src/**/*.integration.test.ts'],
    include: getStrykerTestInclude(['src/**/*.test.ts'])
  }
};

export default config;
```

Add `/.stryker-tmp`, `/reports` and `/stryker-setup-*.js` to `.gitignore`. `defineStrykerConfig` runs Stryker in place, because its sandbox copy breaks module resolution through `node_modules`. In place, Stryker puts the whole tree back as it was when the run started, so `testMutation` refuses a tree with uncommitted changes, and nothing may be edited during a run. It also sets `vitest.related: false`, since the scoped run names its tests itself, and keeps Stryker out of `docs/`, `dist/` and `coverage/`. Each key you pass replaces its default. Lines under `/* v8 ignore */` still show up as `NoCoverage`, because Stryker does not read those comments.

### Branch gate

```typescript
import { gate } from '@mnaoumov/typescript-dev-toolkit/gate';
```

Runs the checks a release runs as its preflight, as a command of its own, so a branch finds out in seconds what would otherwise fail the release minutes in. The steps run fastest-first:

`check:dependencies` → `format:check` → `spellcheck` → `lint:md` → `build` → `lint` → `find-overexposed` → `test:coverage`

A step the project defines no script for is skipped. `--no-build` skips the build when its output is current, and `--integration` runs `test:integration` last.

When the project defines `check:dependencies`, every step runs with `--throw-deprecation` added to `NODE_OPTIONS`, so a Node deprecation warning fails the step that caused it, with a stack that names the caller.

### Dependency check

```typescript
import { assertCleanDependencies } from '@mnaoumov/typescript-dev-toolkit/check-dependencies';
```

Fails on an `npm audit` advisory and on an `npm warn` line from an install, in every npm package of the repository: each folder holding a `package-lock.json` that git does not ignore, nested ones included. It runs `npm audit --json` and `npm ci --dry-run` in each folder, so it installs nothing. `npm ci` runs the root package's own install lifecycle scripts (`prepare` and the like) even in a dry run, so a folder whose `package.json` defines one gets `--ignore-scripts`, and its blocked install scripts are read from `npm install-scripts ls` instead, because that flag hides them from the dry run. That command reads `node_modules`, so such a folder with no `node_modules` is reported as not checked: run `npm ci` there first. Every advisory fails, whatever its severity, and so does every warning, such as an install script that npm blocked or a peer dependency that an override forces.

It runs from the nearest folder above the current one that holds a `package.json`. A repository with no `package.json` at its top, whose packages all sit in sub-folders, is checked from the top of its git repository instead, so run it there and every package is checked.

```typescript
// scripts/check-dependencies.ts
import { assertCleanDependencies } from '@mnaoumov/typescript-dev-toolkit/check-dependencies';
import { wrapCliTask } from '@mnaoumov/typescript-dev-toolkit/cli-utils';

await wrapCliTask(() => assertCleanDependencies());
```

Add it as the `check:dependencies` script. The gate, and so the release preflight and CI, run it first, and run every later step under `--throw-deprecation`. A project opts in by adding the script once its current findings are cleared, so no project turns red the day it updates the toolkit.

The check also fails when an npm script, a config file at the top of the package or a GitHub workflow still runs `jiti`. Node runs a `.ts` file itself, so write `node scripts/build.ts` instead of `jiti scripts/build.ts`.

Decide each blocked install script with `npm install-scripts approve <package>` or `npm install-scripts deny <package>`, which writes `allowScripts` in `package.json`.

A finding that nothing on your side can fix yet, such as an advisory with no patched release, goes into `dependency-check-exceptions.json` at the repository root. Each entry names one advisory id or a piece of one warning's text, why it is let through, and the last day it applies:

```json
[
  { "advisory": "GHSA-xxxx-xxxx-xxxx", "reason": "No patched release of the package yet.", "expires": "2027-01-31" },
  { "warning": "peer eslint@\"^9\" from @microsoft/eslint-plugin-sdl", "reason": "The plugin does not support ESLint 10 yet.", "expires": "2027-01-31" }
]
```

An exception never silences a finding for good. Once it expires, its finding fails again. A live exception that covers no finding fails too, so it is removed once the fix ships. An `npm audit` that cannot reach its endpoint is reported as "could not check": it is neither a finding nor a pass, and the check fails until the endpoint answers. The audit is asked twice before that, so one dropped connection does not fail the check. While anything could not be read, no exception is reported as unused.

### Pack smoke

```typescript
import { smokePack } from '@mnaoumov/typescript-dev-toolkit/pack-smoke';
```

Uses the package the way a consumer gets it. It runs `npm pack`, installs the tarball into an empty project and loads every module the `exports` field reaches. Each module is imported in one ES module process and required in a separate CommonJS process. Then it runs every bin with `--help`. It fails on a file the tarball leaves out, an `exports` entry naming a missing file, a module that throws while loading, a bin that does not start, and an optional peer that the install brought in. An exported `.json` file, such as a tsconfig preset a consumer names in `extends`, is data rather than a module: it must be in the tarball and parse as JSON, and it is neither loaded nor type-checked. Run it after the build, because `npm pack` packs whatever `dist/` holds. It installs the package's dependencies from the registry, so it belongs in CI after the gate rather than in the gate itself.

```typescript
// scripts/smoke-pack.ts
import { wrapCliTask } from '@mnaoumov/typescript-dev-toolkit/cli-utils';
import { smokePack } from '@mnaoumov/typescript-dev-toolkit/pack-smoke';

await wrapCliTask(() =>
  smokePack({
    bins: [{ arguments: ['--version'], name: 'my-tool' }],
    installedOptionalPeers: [{ name: 'yaml', reason: 'a dependency depends on it' }],
    peerBoundModules: ['docs-site', 'docs-site/api-docs']
  })
);
```

- `peerBoundModules` lists globs over exported subpaths: `.` for the package root, `docs-site/api-docs` for `<package>/docs-site/api-docs`. These name the modules whose whole job needs an optional peer. Such a module may fail to load only because an optional peer is missing. Any other failure, including a missing package that is not an optional peer, still fails the smoke. A glob matches every subpath that names the module, so `docs-site` and `docs-site/index` both work. Name the modules one by one where you can, because a wide glob also excuses a module that should load without the peer.
- `hostProvidedPackages` lists globs over package names, such as `['obsidian', '@codemirror/*', '@lezer/*']`. These name the packages the host application supplies at runtime, whose npm package cannot be loaded on its own: `obsidian` ships types only. Any exported module may fail to load only because a listed package is missing, and the summary line counts those modules. Any other failure still fails the smoke. The type check is unaffected, because such a package ships its declarations.
- `installedOptionalPeers` lists the optional peers that a dependency installs anyway, each with its reason. The smoke reports them instead of failing.
- `bins` changes the arguments and the expected exit code of a bin. A bin left out of the list is run with `--help` and must exit `0`.
- `shouldCheckTypes` (default `true`) checks the types a consumer gets. Inside the same project, TypeScript resolves an import of every exported module through `exports` three ways: `node16` from an ES module file, `node16` from a CommonJS file, and `bundler`. It fails on a module whose types do not resolve, on an import the compiler refuses (a CommonJS file importing ES module types), and, under `node16`, on types in a different module format from the file Node loads (types that say CommonJS for an ES module, or the reverse). A package that ships no declarations at all is reported and not checked. `node10` resolution is not checked, because it ignores `exports`, so no subpath resolves there without `typesVersions`.

An entry that no longer applies is a failure: a glob that names no module, a host-provided glob that stopped no module from loading, an accepted peer that is no longer installed, or a bin the package does not declare. That keeps the configuration from going stale.

### Release

```typescript
import { updateVersion } from '@mnaoumov/typescript-dev-toolkit/version';
```

Runs the gate, bumps the version, writes `CHANGELOG.md`, commits, tags, pushes and creates the GitHub release. It refuses a bump lower than the commits since the last release require, a changelog section that fails `lint:md` or `spellcheck`, and a run without a terminal unless it is given `--changelog-file <path>` or `--no-changelog-editing`. Before the build it also refuses a `node_modules` that differs from `package-lock.json` (a package installed at another version than the lock's, or a locked package that is missing), naming each with both versions, because assets built from such a tree differ from what anyone rebuilding the tag with `npm ci` gets. Run `npm ci` and release again.

The changelog section it generates from the commits is grouped for readers: a one-line summary, then `### Breaking changes`, `### New`, `### Fixed`, `### Improved`, `### For developers`, `### Documentation` and `### Other changes`, sorted by each commit's Conventional-Commits type. A commit scoped `api` or `api-contract` goes under `### For developers`. Commits of type `build`, `chore`, `ci`, `refactor`, `style` and `test` are counted in the summary rather than listed, unless they are marked breaking, and so is a `deps` commit that only clears an advisory (its description names an advisory, an audit, a vulnerability, a `GHSA-` or a `CVE-` id). The text of a `BREAKING CHANGE:` footer is listed under its entry, up to the first blank line, issue reference line or trailer (`Co-Authored-By: ...`), and a list in it keeps its items. A breaking merge whose own message has no footer takes the footers of the commits it carries. Identical entries are merged, an issue-closing `re #<n>` subject is replaced by the issue title on its body's first line without its `[BUG]` or `[FR]` prefix, and an issue closed by several commits is listed once, in the earliest section. `--changelog-style commits` writes the older one-bullet-per-commit list instead, and `--changelog-file <path>` replaces the generated section with prepared notes.

Once the release is published, it sets the GitHub repository description from `package.json` `description` when the two differ, with your own `gh` login. A `private` package, or one with no `description`, is left alone, and `--no-github-description` turns the step off. A failure is a warning naming the `gh repo edit --description` command that fixes it, because the release is already public.

### Publish

```typescript
import { publish } from '@mnaoumov/typescript-dev-toolkit/npm-publish';
```

Publishes the package to NPM. It carries no credentials of its own: run it from a CI job registered as a [trusted publisher](https://docs.npmjs.com/trusted-publishers) for the package, where the npm CLI trades the job's OIDC token for a publish grant.

### Documentation site

```typescript
import {
  buildDocsSite,
  devDocsSite,
  previewDocsSite
} from '@mnaoumov/typescript-dev-toolkit/docs-site/docs-site-commands';
```

Builds, serves or previews a package's Astro + Starlight documentation site: the guides under `docs/src/content/docs`, and an API reference generated from the package's TSDoc. The build also renders an Open Graph card per page and checks every link of the output. The external half of that check honors `LINK_CHECK_SKIP` as the Markdown lint does (see [Lint Markdown](#lint-markdown)), so `LINK_CHECK_SKIP=mail.tm npm run docs:build` builds a site linking a host your network blocks, with a `WARNING` line per skipped link. A host known to fail or throttle for reasons unrelated to the link, such as `forum.obsidian.md` during an outage, gets a `WARNING` too instead of failing the build. Each takes the same configuration the site's `astro.config.ts` passes to `defineDocsSiteConfig` (`@mnaoumov/typescript-dev-toolkit/docs-site/astro-config`). Astro, Starlight and the generator's other dependencies are optional peers, which a project installs only to build a site. `buildDocsSite` and `devDocsSite` load the generators when they run, so `previewDocsSite` needs only Astro.

`devDocsSite` and `previewDocsSite` pass the script's own command-line arguments on to `astro dev` and `astro preview`, so `npm run docs:preview -- --port 4399` serves on that port. Pass an array as the second argument to give Astro other arguments.

#### Repository homepage

Set `repoHomepage` in the site's configuration to have `buildDocsSite` keep the repository's GitHub homepage pointing at the site. The URL it expects is the site's own: Astro's `site` plus its `base`, with a trailing slash.

<!-- snippet-check: context import type { DocsSiteConfig } from '@mnaoumov/typescript-dev-toolkit/docs-site/docs-site-config'; -->
```typescript
export const DOCS_SITE_CONFIG: DocsSiteConfig = {
  owner: 'your-account',
  repo: 'your-package',
  repoHomepage: 'set',
  siteOrigin: 'https://your-account.github.io',
  title: 'Your Package'
};
```

- `'off'` (the default) does nothing.
- `'check'` compares the homepage with the site's URL and, on a mismatch, prints a warning with the `gh repo edit <owner>/<repo> --homepage <url>` line that fixes it.
- `'set'` also sets a mismatched homepage, through the `gh` CLI with the credentials it already has.

It never fails the build. A workflow's `GITHUB_TOKEN` can read the homepage but cannot change repository settings, so in CI `'set'` reports the mismatch like `'check'`, as a `::warning::` annotation. Pass the token to the build step as `GH_TOKEN` so `gh` can read the repository; run `docs:build` once locally, or the printed command, to set it.

#### Guide snippets

```typescript
import {
  assertDocsSnippetsCompile,
  findDocsSnippetProblems
} from '@mnaoumov/typescript-dev-toolkit/docs-site/docs-snippets';
```

Type-checks every fenced `ts`, `typescript`, `js` and `javascript` block of the guides under `docs/src/content/docs`, the generated `api` folder excepted, each as a module of its own, with the project's `tsconfig.json`. A JavaScript block is checked with `checkJs` and is not held to implicit `any`. `assertDocsSnippetsCompile` throws listing every problem as `path:line - TS<code>: <message>`, for a `docs:check-snippets` script; `findDocsSnippetProblems` returns them, for a test.

- `prelude` declares the names every guide may use without declaring them, as a module: a `declare global { ... }` block with the imports it needs.
- `compilerOptions` is laid over the `tsconfig.json` ones. A package whose guides import it by its own name passes `paths` mapping that name onto its sources, with absolute paths.
- `<!-- snippet-check: context <TypeScript> -->` on a line above a fence prepends declarations or imports to that one block, for a name its prose has introduced. Several such lines add up.
- `<!-- snippet-check: skip <reason> -->` above a fence exempts a block that is deliberately not compilable. A skip without a reason is reported.

#### Outdated references

```typescript
import { assertNoOutdatedReferences } from '@mnaoumov/typescript-dev-toolkit/docs-site/outdated-references';
```

Fails on a reference that sends a reader to the retired `obsidian-dev-utils` package: one of its module paths, a link into its repository, an import of it, or its legacy `__obsidianDevUtils.sharedAbortController` console recipe. The bare name is not flagged, because it is still a wire name. It scans `README.md`, the guides (not the `api` folder), and every non-test `.ts` file under `src/` and `scripts/`, skipping whichever is missing. A line that names an old address on purpose carries `outdated-reference-ok`.

### Rewrite changelog

```bash
npx -p @mnaoumov/typescript-dev-toolkit rewrite-changelog [--write] [--link-references] [--releases | --sync-releases] [--overwrite-edited-releases] [--only=<versions>] [--path=<file>]
```

Rewrites the published sections of `CHANGELOG.md` into the grouped layout that `npm run release` writes for a new release, so the project's history reads the same way as its next release. Run it from the repository root. Without `--write` it only reports what it would do.

- **A section is rewritten only if it is still a flat list of commit subjects.** Its bullets are matched back to the first-parent commits between its tag and the previous section's tag. That recovers the issue title an issue-closing `re #<n>` merge carries in its body, and the text of the `BREAKING CHANGE:` footer. A bullet that no commit matches is grouped from its own text.
- **Any other section was written or edited by a person, so it is kept as it is.** That covers prose, sub-headings and an already grouped section, so a second run changes nothing.
- **Every heading is kept verbatim**, dates included.
- **A rewritten section links its issue references** to the repository `origin` names on GitHub: a bare `#10` is written as `[#10](https://github.com/<owner>/<repo>/issues/10)`, because GitHub autolinks `#10` in a release body but not in a file. `/issues/<n>` reaches a pull request or a discussion too, since GitHub redirects it. Without a GitHub `origin` the references stay bare.
- **`--link-references` links the references of every section instead, and changes nothing else.** It converts sections written before the release linked them, already grouped ones included: in each bullet that ends in a parenthesized list of references, a bare `#n` becomes a link and `owner/repo#n` becomes the issue URL. With `--releases` it edits the matching GitHub releases the same way. It needs a GitHub `origin`, and cannot be combined with `--sync-releases`.
- **`--releases` also rewrites the GitHub release of each rewritten section.** It edits the release notes and does not re-release. A release is rewritten only if its notes, above the `**Full Changelog**` compare link, are still the section as it was, so notes edited after publishing are left alone. The compare link is kept. All the releases are read in one paginated `gh api` call.
- **`--overwrite-edited-releases` rewrites those edited releases too**, from the changelog. Use it when the changelog was corrected after the release, for example to remove text that must not be public, so the release still carries the old text.
- **`--only=<versions>` narrows the GitHub releases edited** to a comma-separated list, each with or without a leading `v`. It leaves the changelog handling as it is, and a version that names no section is refused before anything is written.
- **`--sync-releases` sets the release notes from the changelog as it stands and leaves the changelog alone**, whatever layout a section has. It needs `--write` to change anything. On its own it replaces only notes that differ from their section by formatting, such as the code marks `lint:md:fix` adds. With `--overwrite-edited-releases` it replaces any that differ, so `--only` picks the few that should.
- **A failed release edit is tried three times.** Any that still fail are listed at the end with the `--sync-releases` command that finishes them, and the command exits with `1`. A plain re-run would not retry them, because their sections are already rewritten.

Lint the result before committing it (`npm run lint:md` and `npm run spellcheck`): an issue title is user-written text. Then run `--sync-releases --write`, so the releases carry whatever `npm run lint:md:fix` changed.

`--help` (or `-h`) prints the usage and exits `0` without reading anything, whatever else is passed. So do `sync-upstreams --help` and `check-toolkits --help`.

### Check the toolkits

```bash
npx --no check-toolkits
```

Asks, in seconds, what the release preflight asks about the installed tooling: whether `node_modules` matches `package-lock.json`, and whether every declared `@mnaoumov/*-toolkit` package is the newest version the project can take. A toolkit held back by the range of another installed package passes with a warning, as it does in the release. It exits `1` and names each problem with its fix, also when the registry cannot be asked.

Run it right before you dispatch a release to CI. There the preflight runs only after the test suites, so a toolkit published since your last dependency update would fail the run at its end. `--no` keeps `npx` from fetching another package when the installed toolkit is too old to have the command.

### Sync upstreams

```bash
npx sync-upstreams [--dry-run] [--only=<name>[,<name>]] [--base=<branch>] [--config=<path>]
```

For a repository that vendors upstream code: checks every upstream that `upstreams.json` lists and opens or updates one PR per upstream that moved, on the branch `upstream/<name>`. The PR carries the upstream compare link, the changed upstream files, the output of the handler and the verify command, and the diff summary of what was generated. A failing handler or verify still opens the PR, as a draft, so a breaking upstream change is seen rather than skipped. Nothing is merged automatically.

```json
{
  "verify": "npm run lint && npm test",
  "upstreams": [
    {
      "name": "sample",
      "repo": "owner/sample",
      "ref": "main",
      "commit": "<the commit the vendored copy matches>",
      "paths": ["src/**"],
      "handler": "npm run sync:sample"
    },
    {
      "name": "lib",
      "npm": "some-lib",
      "tag": "latest",
      "version": "1.2.3",
      "handler": "npm run sync:lib",
      "verify": "npm run build"
    }
  ]
}
```

A git entry follows a branch or tag on GitHub, pinned to a commit, and a move that touches none of its `paths` (globs) opens no PR. An npm entry follows a dist-tag (`latest` when absent), pinned to a version. The handler is a shell command that turns the newer upstream into changes in this repository; it runs with `UPSTREAM_NAME` and `UPSTREAM_TARGET` (the new commit or version) set, and the sync then records the new pin unless the handler already moved it. An entry's own `verify` replaces the top-level one.

`--dry-run` prints each PR and changes nothing. `--base` names the branch the PRs target (`main` by default). `GITHUB_TOKEN` is sent to the GitHub API when set, and `gh` must be authenticated for anything but a dry run. The same logic is importable from `@mnaoumov/typescript-dev-toolkit/upstream-sync` (`syncUpstreams`) and `@mnaoumov/typescript-dev-toolkit/upstream-sync-cli` (`runSyncUpstreamsCli`).

To run it on a schedule, call the reusable workflow, pinned to a release tag:

```yaml
on:
  schedule:
    - cron: '17 4 * * *'
  workflow_dispatch:
permissions:
  contents: write
  pull-requests: write
jobs:
  sync:
    uses: mnaoumov/typescript-dev-toolkit/.github/workflows/sync-upstreams.yml@3.3.0
```

It takes `install-command` (`npm ci`), `setup-command` (none), `sync-command` (`npx sync-upstreams`), `node-version-file` (`.nvmrc`), `config`, `base` (the branch the workflow runs on), `only` and `dry-run` as inputs. A PR opened with `GITHUB_TOKEN` triggers no other workflow, which is why the verify command runs inside the sync.

## Script entry points

Run the commands through `npm run` with a TypeScript entry point per script, which Node 22.18 or newer runs itself:

```json
{
  "scripts": {
    "build": "node scripts/build.ts",
    "format": "node scripts/format.ts",
    "gate": "node scripts/gate.ts",
    "lint": "node scripts/lint.ts",
    "release": "node scripts/version.ts",
    "test": "node scripts/test.ts"
  }
}
```

Node erases the types and compiles nothing, so a script, and every source file it imports, can use no `enum`, parameter property or value `namespace`. The shared ESLint config reports them in `scripts/` with `typescript-dev-toolkit/erasable-syntax-only`. Type stripping is stable from Node 24.12, so the toolkit's own repositories require that version for development through `devEngines.runtime` in `package.json`.

Each script wraps its command in `wrapCliTask`, which turns a thrown error into a failing exit code:

```typescript
import { wrapCliTask } from '@mnaoumov/typescript-dev-toolkit/cli-utils';
import { lint } from '@mnaoumov/typescript-dev-toolkit/linters/auto';

await wrapCliTask(async () => {
  await lint();
});
```

## Skipping a command

Every npm script can be switched off by an environment variable: take the script's name, uppercase it, and replace every non-alphanumeric character with `_`. `LINT_MD=0 npm run lint:md` prints `Skipped (LINT_MD is off).` and succeeds. The off values are `0`, `false`, `off` and `no`, and the variable can sit in a gitignored `.env` file.

## Ignored paths follow `.gitignore`

The commands that walk the whole project (`lint`, `lint:md`, `format`, `spellcheck`) skip whatever `.gitignore` skips, so a generated folder is excluded from every check the moment it is gitignored.

## Audit findings in the dependency tree

`npm audit` in a project that uses this package can report an advisory that no version of this package can clear. A dependency pins the vulnerable version within a range that excludes the fix, and an `overrides` entry in a dependency's own `package.json` does not reach the projects that install it. Add the override to your project's `package.json` and run `npm install`:

```json
{
  "overrides": {
    "katex": "^0.19.1"
  }
}
```

- `katex` [GHSA-238p-pmpm-9mq7](https://github.com/advisories/GHSA-238p-pmpm-9mq7) (low), fixed in 0.18.2. It reaches every project through `markdownlint` and `markdownlint-cli2`: `markdownlint` pins `micromark-extension-math` 3.1.0, which declares `katex` `^0.16.0`. `markdownlint` imports only the math syntax extension, never the KaTeX renderer. Upstream: [micromark/micromark-extension-math#16](https://github.com/micromark/micromark-extension-math/issues/16).

`fflate` [GHSA-px8p-9vwx-vf98](https://github.com/advisories/GHSA-px8p-9vwx-vf98) needed an override too, until `satori` 0.64.1 moved to the fixed `fflate` 0.7.5. A project on `satori` 0.64.1 or later can drop its `fflate` override.

Drop an override once the upstream release that fixes it is out and `npm audit` stays clean without it.
