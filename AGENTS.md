# AGENTS.md

## Filing an issue (for AI agents and humans)

Open issues through the [issue forms](https://github.com/mnaoumov/typescript-dev-toolkit/issues/new/choose), not as blank issues.

Filing from the CLI or the API (`gh issue create --body`, or an AI agent filing for you) skips the form, and `gh issue create --template` cannot load an issue form. In that case, open the matching form in [`.github/ISSUE_TEMPLATE/`](https://github.com/mnaoumov/typescript-dev-toolkit/tree/HEAD/.github/ISSUE_TEMPLATE), copy every field as a `### <label>` heading in the form's order, and fill in each one. Always state the version you used and your operating system.

## Project overview

`@mnaoumov/typescript-dev-toolkit` — Generic TypeScript project tooling: build, lint, format, spellcheck, test, gate and release scripts.

It depends on `@mnaoumov/typescript-lib` only, and every other `@mnaoumov` repository builds, lints, tests and releases with it. It is tooling: it runs in Node, so all of `src/` is linted as scripts.

- **It builds itself from its own sources.** `scripts/*.ts` import `../src/*.ts`, never `@mnaoumov/typescript-dev-toolkit/...`: a package cannot install itself, and building from the sources is what lets a change here be used by its own gate before it is released.

## Topic files: read one before the work it names

This file holds only what every edit needs. The rest is in `docs/agents/`. When a line below matches your work, read its file before you start.

Lint and format:

- **Before you turn an upstream `ESLint` rule on, off or into a wrapper, adopt a new major of `eslint-plugin-unicorn` or `typescript-eslint`, or change `defineEslintConfigs`:** [eslint-config.md](./docs/agents/eslint-config.md)
- **Before you add or change an in-house `typescript-dev-toolkit/*` rule, or answer a report of one:** [eslint-rules.md](./docs/agents/eslint-rules.md)
- **Before you change how `lint()` or `format()` picks and runs `ESLint`, `Biome`, `dprint` or `Prettier`, a shared formatter configuration, a `@stylistic` rule or the `dprint` version:** [lint-and-format-runners.md](./docs/agents/lint-and-format-runners.md)
- **Before you change the shared `markdownlint` configuration or a custom rule of it:** [markdownlint-rules.md](./docs/agents/markdownlint-rules.md)
- **When `lint:md` reports a link, or before you change the markdown `lint()`, a tolerated status code, `LINK_CHECK_SKIP` or `getBulkConcurrency`:** [markdown-link-check.md](./docs/agents/markdown-link-check.md)
- **Before you change the `.env.example` check that ends a clean `lint`:** [env-example.md](./docs/agents/env-example.md)

Build and dependencies:

- **Before you change a `build:*` step, the barrels, `generateLibraryExports`, what the published declarations reference, `skipLibCheck` or a check of the build output, or re-export a type of an ESM-only package:** [library-build.md](./docs/agents/library-build.md) (L8)
- **Before you change a function that is serialized into emitted modules (`preprocess-plugin.ts`), or let `lint:fix` touch one:** [banner-functions.md](./docs/agents/banner-functions.md) (L15)
- **Before you change `svelteWrapperPlugin` or its preprocessor:** [svelte-plugin.md](./docs/agents/svelte-plugin.md)
- **When `smoke:pack`, `pack-smoke-options.test.ts` or `check:reproducible` fails, or before you change one of them, add an optional peer, or add a bin:** [package-checks.md](./docs/agents/package-checks.md)
- **When `check:dependencies` fails, or before you change it:** [check-dependencies.md](./docs/agents/check-dependencies.md)
- **Before you change how a script, a test or `tsconfig.json` resolves this package or a sibling `@mnaoumov/*` package:** [standalone-layout.md](./docs/agents/standalone-layout.md)
- **Before you change `exec` or spawn a command with a long argument list, or when Windows says the command line is too long:** [exec.md](./docs/agents/exec.md) (L18)

Tests:

- **When a test of this repository times out, a mock or a stubbed global does not apply, or a test log shows only totals; and before you change `vitest.config.ts`:** [unit-tests.md](./docs/agents/unit-tests.md)
- **Before you change `test()`, `testCoverage()`, `testWatch()` or a shared `Vitest` or `Jest` configuration:** [test-runners.md](./docs/agents/test-runners.md)
- **Before you run or change `test:mutation`:** [mutation-testing.md](./docs/agents/mutation-testing.md). It works in place, so commit first and edit nothing during a run

Commits, release and docs:

- **Before you release this package, or change `publish-npm.yml`:** [releasing.md](./docs/agents/releasing.md). When a release stops after its tag, read about `--resume` in [release-engine.md](./docs/agents/release-engine.md)
- **Before you change `updateVersion`, a release preflight check, `--resume`, `--dry-run` or how released issues are closed:** [release-engine.md](./docs/agents/release-engine.md)
- **Before you change how a changelog section or the release notes are generated, checked or rewritten (`rewrite-changelog`), or when a release refuses its section:** [changelog.md](./docs/agents/changelog.md)
- **Before you change the shared `commitlint` configuration, or when it refuses a message:** [commitlint.md](./docs/agents/commitlint.md)
- **Before you change the shared `nano-staged` configuration or `readIndexContent`:** [nano-staged.md](./docs/agents/nano-staged.md)
- **Before you change `src/docs-site/`, `assets/docs-site/` or a check of the built site:** [docs-site.md](./docs/agents/docs-site.md)
- **Before you change `sync-upstreams` or its reusable workflow:** [upstream-sync.md](./docs/agents/upstream-sync.md)
- **Before you change what a consumer's `scripts/*.ts` and root config files look like:** [consumer-scripts.md](./docs/agents/consumer-scripts.md)

**New text goes into a topic file, never here.** A new topic gets a line above in the same commit. An agent loads this whole file into every session, so it stays under 40000 characters.

## Commands

Every script is a thin entry point under `scripts/`, run with plain `node` (24.12 or newer, `devEngines.runtime` in `package.json`), over the shared tooling in `@mnaoumov/typescript-dev-toolkit` (and `@mnaoumov/obsidian-dev-toolkit` for an Obsidian package).

- `npm run check:dependencies` — the dependency check ([check-dependencies.md](./docs/agents/check-dependencies.md)): `npm audit` and `npm ci --dry-run` in every lockfile folder, against `dependency-check-exceptions.json`. It needs the network.
- `npm run gate` — **the branch gate: run it before committing.** It is the same code `npm run release` runs as its release preflight: the lockfile check, `check:dependencies`, `format:check`, `spellcheck`, `lint:md`, `build`, `lint`, `find-overexposed`, `test:coverage`. `npm run gate -- --no-build` skips the build when the output is current. CI (`.github/workflows/ci.yml`) runs the whole gate.
- `npm run build` — every `build:*` step this package defines, in order (`scripts/build.ts`).
- `npm test` / `npm run test:coverage` / `npm run test:watch` — the unit tests; `test:coverage` holds all four thresholds at 100%.
- `npm run test:integration` runs the integration project (real `markdownlint-cli2`, `cspell` and shell round trips). `scripts/helpers/echo-args.mjs` is its argument-echo fixture.
- `npm run smoke:pack` — packs the built package, installs it into an empty project, loads every exported module as ESM and as CommonJS and runs the bins ([package-checks.md](./docs/agents/package-checks.md)). Run it after `npm run build`. CI runs it after the gate. The install fetches every dependency, so it needs the network: about 20 s in CI, minutes on a loaded machine.
- `npm run check:reproducible [-- --no-build]` — builds the working tree and `git archive HEAD` extracted elsewhere, and requires `dist/` to match byte for byte ([package-checks.md](./docs/agents/package-checks.md)). Commit first: an uncommitted change is a difference.
- `npm run test:mutation [<module.ts> ...]` — Stryker mutation testing, on demand only, on a committed tree ([mutation-testing.md](./docs/agents/mutation-testing.md)); reports land in `reports/mutation/`.
- `npm run lint` / `npm run lint:fix` — ESLint. A warning fails it. ESLint is type-aware and reads the generated barrels, so build first on a fresh clone.
- `npm run lint:md` / `npm run lint:md:fix`, `npm run format` / `npm run format:check`, `npm run spellcheck` — markdownlint (with the soft-break rule on: every paragraph is one physical line), dprint and cspell.
- `npm run docs:build` / `npm run docs:dev` / `npm run docs:preview` — this package's own documentation site (`scripts/docs-site-config.ts`, `astro.config.ts`, `docs/`): the API reference generated into `docs/src/content/docs/api`, the Open Graph cards, `astro build` into `docs/dist`, then a check of every link of the output, external ones included. `.github/workflows/build-pages.yml` builds and deploys it to `https://mnaoumov.dev/typescript-dev-toolkit/` on every published release.
- `npm run docs:check-snippets` — type-checks every fenced `ts` / `js` block of the guides (`src/docs-site/docs-snippets.ts`, configured in `scripts/docs-snippets-config.ts`). The guides import this package by name, which it cannot install, so the check maps `@mnaoumov/typescript-dev-toolkit/*` onto `src/*.ts` through its `compilerOptions`; there is deliberately no `tsconfig.json` `paths` entry, which would let a script import the package by name. The gate runs the same check, and `src/docs-site/outdated-references.ts` over this repo, as `scripts/docs-checks.test.ts` in the `unit-tests:scripts` project. Both modules are exported for every `@mnaoumov` package's own gate, which supplies its own `prelude`.
- `npm run commit` — a guided Conventional-Commits message.
- `npm run release '--' <type> [--no-changelog-editing]` — the release. Quote the `--` in PowerShell.

## Commits

Conventional Commits, enforced by commitlint in the `commit-msg` hook, which also refuses a header the spellchecker rejects. The `pre-commit` hook runs nano-staged: spellcheck, `lint:fix`, `format` and `lint:md:fix` on the staged files. Set `NANO_STAGED=0` in a gitignored `.env` to skip it.

- Use `npm run commit` (Commitizen) for guided commit messages
- Before each commit, run these commands and ensure they complete without errors:
  - `npm run spellcheck`
  - `npm run build:compile`
  - `npm run lint:fix`
  - `npm run format`
- Before pushing a branch you intend to release from, run **`npm run gate`** — the four preflight-only checks it adds on top of the list above are the ones a release otherwise fails on 15 minutes in.

## Carried over from obsidian-dev-utils

These sections were written in the `obsidian-dev-utils` workspace, where this package lived until it moved here with its history, and they still govern it. "This repository" or "this library" in them means that workspace; a path of another package is written `mnaoumov/<package>:<path>`, the file in that package's own repository.

The same holds for [banner-functions.md](./docs/agents/banner-functions.md), [changelog.md](./docs/agents/changelog.md), [commitlint.md](./docs/agents/commitlint.md), [consumer-scripts.md](./docs/agents/consumer-scripts.md), [exec.md](./docs/agents/exec.md), [library-build.md](./docs/agents/library-build.md), [nano-staged.md](./docs/agents/nano-staged.md), [release-engine.md](./docs/agents/release-engine.md), [releasing.md](./docs/agents/releasing.md) and [unit-tests.md](./docs/agents/unit-tests.md).

### File Structure

Every source file follows this pattern:

```typescript
/**
 * @file
 *
 * Brief description of module purpose.
 */

import type { SomeType } from './some-module.ts';

import { something } from './other-module.ts';

export function myFunction(param: Type): ReturnType {
  // ...
}
```

### Naming

- Directories: kebab-case (e.g., `script-utils/bundlers/esbuild-impl`, `test-runners`)
- **Exception:** `constructors/` files use camelCase matching the exported function name (e.g., `getDomEventsHandlersConstructor.ts`), mirroring the `obsidian-typings` Constructors convention
- **An `Async` suffix disambiguates, it does NOT mean "this returns a promise".** Add it only when a synchronous counterpart of the same name already exists and would otherwise collide. Being `async` is never on its own a reason for the suffix — measured 2026-07-31, ~18 suffixed members against ~179 async members without one, and **every** established use resolves a name collision: `onloadAsync` (Obsidian's `onload`), `hideAsync`, `triggerAsync`/`tryTriggerAsync`, `createDivAsync`/`createElAsync`/… (Obsidian's sync `createDiv`/`createEl`), `setTimeoutAsync`/`requestAnimationFrameAsync`/`setImmediateAsync`/ `nextTickAsync` (the callback-based globals), `replaceAllAsync` (`String.replaceAll`), `noopAsync` (`noop`). (`invokeAsyncSafely` is not a counter-example — its `Async` is mid-name, describing what it invokes.) A `*Params` interface is named after its method, so it follows the method either way.

### Documentation

- Every exported function/class requires JSDoc with `@param` and `@returns` tags
- Every file requires a `@file` JSDoc comment at the top
- Test files and mock files are exempt from documentation requirements

### Imports

- Sorted alphabetically (enforced by `eslint-plugin-perfectionist`)
- Always include `.ts` extension in relative imports

### Unit tests

- Vitest with explicit imports (globals: false) — always import `describe`, `it`, `expect`, etc. from `'vitest'`
- Test environment: `node` by default; use `// @vitest-environment jsdom` directive for browser tests
- Coverage provider: v8
