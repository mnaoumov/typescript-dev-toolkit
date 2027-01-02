# CHANGELOG

## 19.2.0

This release has 2 new features, 4 fixes and 1 improvement. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### New

- **pack-smoke:** check the pack smoke options against the sources with `smokeSources`
- **markdownlint:** report an AGENTS.md too long to load, or a topic file it does not name

### Fixed

- **test-runners:** fail a jest run that exits with 0 before its end
- **test-runners:** fail a vitest run that exits with 0 before its end
- **docs-site:** warn on a link whose host is down, as the markdown check does
- **markdownlint:** warn on a forum.obsidian.md link while the forum is down

### Improved

- **docs-site:** parse a snippet program without the parts its check never reads

## 19.1.0

This release has 1 new feature and 1 fix. 3 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### New

- **release:** check for an outdated toolkit before a release is dispatched

### Fixed

- **eslint:** keep dev-only imports out of published source

## 19.0.1

This release has 2 fixes.

### Fixed

- **exec:** pass an argument with a quote whole through a batch file on Windows
- **exec:** run a program whose path has a space on Windows

## 19.0.0

This release has 1 breaking change and 2 fixes. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Breaking changes

- **build:** type-check and emit declarations with TypeScript 7
  - checkProjectTypes takes tsConfigPath instead of options and rootNames, and no longer takes shouldKeepDiagnostic. A tsconfig.json that sets baseUrl or moduleResolution node fails to compile. In a script of your own, run the compiler with resolveNativeTscCommand from native-typescript, because the tsc command in node_modules/.bin may be either version.

### Fixed

- **check-dependencies:** call no exception unused while something could not be read
- **docs-site:** resolve the checkout path before looking for it in the pages

## 18.1.0

This release has 1 new feature and 3 fixes. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### New

- **eslint:** report a commit prompt that gets no terminal

### Fixed

- **docs-site:** strip import qualifiers that carry an attribute object
- **docs-site:** re-render a damaged or outdated Open Graph card
- **eslint:** stop --fix from dropping a null fallback

## 18.0.1

This release has 1 fix. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Fixed

- **version:** compare release notes with the previous version of the same line

## 18.0.0

This release has 1 breaking change, 2 new features, 1 fix and 1 documentation change. 2 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### Breaking changes

- **lint:** report words that judge a person or a choice, and retired terms
  - `lint` and `lint:md` report a listed word, such as `dummy` or `whitelist`, in a name, a comment, a text or a document. Use the replacement the message gives, exempt a word with the `ignore` option of `no-judging-words`, or turn the rule off.

### New

- **eslint:** require the node: prefix in a member call of require
- **markdownlint:** require the node: prefix on built-in modules in code blocks

### Fixed

- **docs-site:** keep the closing bracket out of a JSDoc autolink

### Documentation

- **agents:** correct how to wait out a GitHub rate limit before resuming a release

## 17.0.0

This release has 1 breaking change.

### Breaking changes

- **lint:** check that `.env` is ignored and `.env.example` names every key
  - `lint` fails a project whose `.env` is tracked or not gitignored, or whose `.env.example` misses a key the code reads or a comment above a key. Add what the error lists, or set `ENV_EXAMPLE=0` to skip the check.

## 16.2.0

This release has 1 new feature, 4 fixes and 1 documentation change. 2 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### New

- **commitlint:** refuse a commit message or changelog entry in a non-Latin script

### Fixed

- **eslint:** keep XML namespace URIs out of the prefer-https rewrite
- **markdownlint:** report a line break written as two trailing spaces
- **changelog:** list the text of a breaking-change footer in the release notes
- **version:** keep a GitHub rate limit from discarding a passed release gate

### Documentation

- **agents:** correct the number of commits the per-line test refused

## 16.1.1

This release has 1 fix. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Fixed

- **docs-site:** load docs-site-commands without ts-morph

## 16.1.0

This release has 1 new feature and 1 fix.

### New

- **check-dependencies:** fail on scripts still run through jiti

### Fixed

- **release:** read a bare number continuing another repository's issue list as that repository's

## 16.0.0

This release has 1 breaking change.

### Breaking changes

- run on Node's own type stripping and drop jiti

## 15.8.0

This release has 1 new feature and 1 fix.

### New

- **eslint:** add `no-jsdoc-tag-in-code`, reporting an at-sign that cuts a JSDoc code span

### Fixed

- **docs-site:** warn about a link behind a bot challenge instead of failing the build

## 15.7.0

This release has 1 new feature, 1 fix and 1 documentation change.

### New

- **version:** credit merged pull requests and their authors in the changelog

### Fixed

- **deps:** ship dprint 0.67.2 and admit ts-morph 29 as a peer

### Documentation

- **version:** keep the credit example out of the generated API links

## 15.6.0

This release has 1 new feature.

### New

- **markdownlint:** fail a bare trailing issue reference in CHANGELOG.md

## 15.5.0

This release has 1 new feature.

### New

- **markdownlint:** warn on a github.com 403 or 429 instead of failing the link check

## 15.4.0

This release has 2 new features. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### New

- **release-preflight:** refuse a node_modules that differs from package-lock.json
- **eslint-rules:** give prefer-noop-async the ignoreInsideCallsTo option

## 15.3.1

This release has 4 fixes.

### Fixed

- hold dprint at 0.66.3, below the 0.67.1 that GHSA-fxr8-mv7q-6p94 reports malware in
- **check-dependencies:** stop the dry run from running the root prepare script
- **changelog:** list feat and fix commits a lower-ranked merge carries
- **eslint:** report prefer-dedent only where the project depends on dedent

## 15.3.0

This release has 1 new feature and 1 fix.

### New

- **docs-site:** honor LINK_CHECK_SKIP in the built site's external link check

### Fixed

- **eslint:** report prefer-noop-async only where the project depends on @mnaoumov/typescript-lib

## 15.2.1

This release has 1 fix.

### Fixed

- **eslint:** treat a dependency's global let and const as host-owned in no-top-level-global

## 15.2.0

This release has 1 new feature and 1 fix. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### New

- **release:** set the GitHub repository description from package.json after publishing

### Fixed

- **release:** put already changed files back to their content after a dry run

## 15.1.2

This release has 1 fix. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Fixed

- **deps:** admit every satori 0.x minor in the optional peer range

## 15.1.1

This release has 2 fixes. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Fixed

- **deps:** admit satori 0.66 in the optional peer range
- **release:** treat a reference to a discussion as left open, not a failure

## 15.1.0

This release has 1 new feature. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### New

- **changelog:** write issue references as links in CHANGELOG.md

## 15.0.0

This release has 1 breaking change.

### Breaking changes

- **eslint:** adopt eslint-plugin-unicorn 81 in the shared config

## 14.1.4

This release has 1 fix. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Fixed

- **deps:** admit satori 0.65 in the peer range

## 14.1.3

This release has 1 fix.

### Fixed

- **deps:** admit @astrojs/markdown-satteri 0.5 in the peer range

## 14.1.2

This release has 1 fix.

### Fixed

- **eslint:** skip host-owned globals in no-top-level-global

## 14.1.1

This release has 1 fix. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Fixed

- **docs-site:** warn on a 408 or 429 that outlasts the retries, rather than report a broken link

## 14.1.0

This release has 1 new feature.

### New

- **eslint:** add no-top-level-global, reporting a global outside the project namespace

## 14.0.0

This release has 1 breaking change and 1 fix. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Breaking changes

- **release-preflight:** refuse a version script, the release entry is release

### Fixed

- **markdownlint:** skip explicit paths inside node_modules folders

## 13.3.0

This release has 1 new feature. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### New

- **check-dependencies:** check a repository with no root package.json from its git top

## 13.2.0

This release has 2 new features. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### New

- **eslint:** add no-child-process-shell, reporting a child_process call with a shell option
- **exec:** add shouldCaptureStderr to tee stderr in the interactive mode

## 13.1.0

This release has 1 new feature and 1 documentation change. 2 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### New

- **gate:** fail the gate on dependency advisories, install warnings and deprecations

### Documentation

- **readme:** move the issue-filing block into the Support section

## 13.0.0

This release has 1 breaking change, 1 new feature and 1 fix. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Breaking changes

- **eslint:** fail `lint` on a deprecated rule that the configuration turns on

### New

- **eslint:** add `no-muted-prompt`, reporting a `readline` prompt that shows nothing

### Fixed

- **docs-site:** read links and ids only inside real tags in the link check

## 12.0.0

This release has 1 breaking change. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Breaking changes

- **eslint:** report `undefined` return types by default

## 11.1.3

This release has 1 fix and 1 documentation change. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Fixed

- **docs-site:** keep one Pagefind UI in the search dialog

### Documentation

- **agents:** record why node:test is not a supported test runner

## 11.1.2

This release has 2 fixes and 1 documentation change. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Fixed

- **deps:** admit satori 0.64 and keep the Open Graph cards inside their frame
- **markdownlint:** read a staged path with a space under LINK_CHECK_SKIP

### Documentation

- **readme:** add the Support section with the Buy Me a Coffee button

## 11.1.1

This release has 2 fixes. 2 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

### Fixed

- **pack-smoke:** check an exported JSON file as data, not as a module
- **markdownlint:** warn on Cloudflare 520-524 and on an unanswered badge host

## 11.1.0

This release has 1 new feature.

### New

- **docs-site:** follow nested re-exports from the public API barrel

## 11.0.0

This release has 1 breaking change and 1 fix.

### Breaking changes

- **biome:** turn on the recommended rules with preset in the shared biome.json

### Fixed

- **release:** refuse only the merge subjects git writes, not an entry starting with the word Merge

## 10.0.0

This release has 1 breaking change, 1 new feature and 1 fix.

### Breaking changes

- **eslint:** adopt eslint-plugin-unicorn 80 and @stylistic 6 in the shared config

### New

- **release:** link the version's npm page in the GitHub release notes

### Fixed

- **release:** hold an outdated toolkit to the version its dependents allow

## 9.0.0

This release has 1 breaking change and 2 new features.

### Breaking changes

- **validate-dependencies:** report declared packages the published output never imports

### New

- **pack-smoke:** accept a module stopped only by a host-provided package
- **pack-smoke:** type-check every exported subpath from a consumer

## 8.3.0

This release has 1 new feature, 1 fix and 4 documentation changes. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### New

- **version:** refuse a release on an outdated @mnaoumov toolkit

### Fixed

- **exec:** survive a child that exits before reading its stdin

### Documentation

- **guides:** explain the fflate and katex audit findings and the overrides that clear them
- **readme:** compare release tools in See also and refresh the search
- **readme:** add the badge line
- **agents:** a timeout on a mocked unit test is load, not a slow test

## 8.2.0

This release has 6 new features, 1 fix and 1 documentation change.

### New

- **version:** add --dry-run, which edits, prints the diff and restores the files without committing
- **version:** resume a release stopped after its tag, and restore edited files on Ctrl+C
- **version:** refuse a release whose branch, origin, tag or gh access is not ready, before any bump
- **reproducible-build:** check the build output depends only on the committed tree
- **vitest-config:** fail when @vitest/coverage-v8 differs from vitest's version
- **pack-smoke:** smoke-test the packed package the way a consumer installs it

### Fixed

- **eslint-config:** walk a mixin base in no-unsafe-class-instance-assignment (<https://github.com/typescript-eslint/typescript-eslint/issues/13214>)

### Documentation

- **agents:** record the pack smoke timing measured in CI

## 8.1.1

This release has 2 fixes.

### Fixed

- **eslint-config:** turn no-unsafe-class-instance-assignment off for test files
- **version:** stop force-pushing the branch when releasing

## 8.1.0

This release has 1 new feature and 2 fixes. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### New

- **version:** refuse release notes that are empty, a compare link or a raw commit list

### Fixed

- **docs-site:** escape backslashes and line breaks in API page frontmatter
- **deps:** require @mnaoumov/typescript-test-toolkit ^1.1.0 and drop the typescript-lib override

## 8.0.0

This release has 1 breaking change and 1 fix. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Breaking changes

- default testCoverage to the full 100% threshold

### Fixed

- **deps:** require @mnaoumov/typescript-lib ^4.0.0

## 7.0.3

This release has 1 fix.

### Fixed

- **deps:** admit satteri 0.11 beside 0.10 in the peer range

## 7.0.2

This release has 1 fix.

### Fixed

- **deps:** take markdownlint 0.42.1 and markdownlint-cli2 0.24.1, dropping the re2js override

## 7.0.1

This release has 1 fix.

### Fixed

- **build:** leave a regular expression literal alone in the extension rewrite

## 7.0.0

This release has 1 breaking change, 4 new features and 1 fix. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Breaking changes

- return null rather than undefined for "no value"

### New

- **build:** add build:validate-built-syntax, parsing every emitted module of dist/lib and bin
- **linters:** add `no-direct-dispose-call`, reporting a direct `[Symbol.dispose]()` call
- **linters:** add no-undefined-return-type, reporting undefined in a declared return-type union
- **changelog:** merge repeated issues, strip form prefixes, hide advisory deps, add For developers

### Fixed

- **build:** keep the quote and rewrite only .ts paths in the extension rewrite

## 6.4.1

This release has 1 fix.

### Fixed

- **rewrite-changelog:** keep the code spans of a matched bullet

## 6.4.0

This release has 1 new feature, 3 fixes and 1 documentation change.

### New

- **rewrite-changelog:** sync releases from the linted changelog

### Fixed

- **markdownlint:** warn on a lasting 502, 503 or 504 in the link check
- **changelog:** unwrap a hard-wrapped issue title from the commit body
- **changelog:** keep a hand-written section that no commit matches

### Documentation

- **changelog:** regroup the published release notes for readers

## 6.3.0

This release has 1 new feature and 1 fix.

### New

- **changelog:** add a rewrite-changelog command that regroups published sections

### Fixed

- **changelog:** escape the brackets of an issue title lifted into a grouped entry

## 6.2.0

This release has 1 new feature, 1 fix and 3 documentation changes. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### New

- **version:** group the generated changelog section for readers

### Fixed

- **eslint:** preserve typed-array slice copies

### Documentation

- drop the Obsidian resources link from See also
- **readme:** link the changelog
- **readme:** compare related TypeScript development tools

## 6.1.0

This release has 1 new feature and 1 fix.

### New

- **version:** publish releases before pushing version bumps

### Fixed

- restore source maps for cached Vitest modules

## 6.0.2

This release has 1 fix.

### Fixed

- **docs:** link inherited members through multiple base classes

## 6.0.1

This release has 1 fix and 1 documentation change. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Fixed

- **markdownlint:** serve linkinator from the root folder so a lone file resolves ../ links

### Documentation

- add issue-filing instructions for AI agents

## 6.0.0

This release has 1 breaking change.

### Breaking changes

- **eslint:** adopt eslint-plugin-unicorn 79 in the shared config

## 5.4.2

This release has maintenance changes only. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

## 5.4.1

This release has 1 fix. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Fixed

- **markdownlint:** warn on a 408 in the link check, and retry it in the site check

## 5.4.0

This release has 1 new feature. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### New

- **eslint:** let prefer-dedent ignore callbacks of named calls, run without the imports

## 5.3.0

This release has 1 new feature.

### New

- **markdownlint:** skip links named in LINK_CHECK_SKIP for one run, warning on each

## 5.2.0

This release has 1 new feature.

### New

- **eslint:** add prefer-dedent, fixing literal arrays joined with a newline to dedent

## 5.1.0

This release has 3 new features and 8 fixes.

### New

- **test-runners:** forward CLI arguments through the test wrappers
- **eslint:** require named patch arguments
- **eslint:** add opt-in readonly member array policy

### Fixed

- **eslint:** leave a locally bound Promise.resolve() to prefer-noop-async
- **over-exposure:** stop reporting symbol-keyed members as unreferenced
- **svelte:** compile TypeScript components without svelte-preprocess
- **eslint:** preserve imports in async no-op fixes
- **test:** honor bulk worker budgets in Vitest runners
- **docs:** respect bulk concurrency limits and bound link retries
- **format:** align dprint with ESLint braces and imports
- honor bulk processor budgets in staged checks

## 5.0.0

1. **Breaking:** enable `typescript-dev-toolkit/no-keyword-identifiers` in the shared ESLint configuration. Bare `object`, `string`, `number`, `boolean`, `symbol`, `bigint`, `undefined`, `arguments`, `function`, `module` and `event` binding names now require a `$` prefix, such as `$object`.
2. Offer scope-aware rename suggestions for local bindings, updating their references while preserving TypeScript annotations. Renames are suggestions only; `lint:fix` never applies them automatically. Contract-sensitive cases and name collisions require a manual rename.
3. Keep compound names, property keys, import aliases and reads of builtin globals legal. Update this package's own bindings to the convention.

## 4.0.0

This release has 1 breaking change.

### Breaking changes

- **eslint:** require readonly properties in all interfaces

## 3.13.1

This release has maintenance changes only. 3 maintenance commits (tests, build, CI, refactoring, dependencies) are not listed.

## 3.13.0

This release has 1 new feature and 1 fix.

### New

- **version:** link the issues a commit body names from the release notes

### Fixed

- **markdownlint:** let a link still rate-limited after the retries pass with a warning

## 3.12.0

This release has 1 new feature.

### New

- **version:** fix a generated changelog section nobody reviews before refusing it

## 3.11.0

This release has 2 new features.

### New

- refuse a changelog-breaking commit subject at commit time and in the release preflight
- **test-runners:** an on-demand test:mutation run with Stryker

## 3.10.0

This release has 1 new feature.

### New

- **docs-site:** an apiIndexIntro override, and no subpath claim under an importStatement hook

## 3.9.0

This release has 1 new feature.

### New

- **docs-site:** a public API barrel mode, and npmjs package links probed on the registry

## 3.8.0

This release has 1 new feature.

### New

- **docs-site:** options for import statements, member routes, excluded folders, type params

## 3.7.4

This release has 2 fixes.

### Fixed

- **upstream-sync:** quote command output without color codes and lead with the failure
- **version:** refuse to tag or push a release commit that did not land on the release branch

## 3.7.3

This release has 1 fix.

### Fixed

- **deps:** bump markdownlint-cli2 to ^0.24.0 so consumers stop resolving smol-toml 1.8.0

## 3.7.2

This release has 1 fix. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Fixed

- **formatters:** exclude .claude/settings.local.json from every dprint run

## 3.7.1

This release has 1 fix.

### Fixed

- **formatters:** allow an explicit dprint path list that dprint.json excludes entirely

## 3.7.0

This release has 1 new feature.

### New

- **docs-site:** type-check guide snippets and flag retired obsidian-dev-utils addresses

## 3.6.4

This release has 1 fix.

### Fixed

- **docs-site:** keep the target of a bare {@link} in plain-text descriptions

## 3.6.3

This release has 1 fix.

### Fixed

- **docs-site:** escape the braces of a function's return type on its API page

## 3.6.2

This release has 1 fix and 1 documentation change.

### Fixed

- **docs-site:** re-render the OG cards when the site logo changes

### Documentation

- replace the site logo and favicon with the approved mark

## 3.6.1

This release has 1 fix.

### Fixed

- **svelte-wrapper-plugin:** load esbuild-svelte at setup, not at module load

## 3.6.0

This release has 1 new feature.

### New

- **library-build:** let generateLibraryIndex leave named modules off the barrels

## 3.5.0

This release has 1 fix.

### Fixed

- **library-build:** treat node: specifiers and Electron builtins as builtins in validateDependencies

## 3.4.0

This release has 1 new feature.

### New

- **library-build:** add validateDependencies, refusing imports a consumer does not install

## 3.3.0

This release has 2 new features and 1 documentation change.

### New

- **upstream-sync:** ship the upstream sync as a sync-upstreams bin and a reusable workflow
- **library-build:** take additional exports entries beside the generated ones

### Documentation

- **agents:** say the standalone nano-staged entry has no .astro writer, and why

## 3.2.0

This release has 1 new feature.

### New

- **nano-staged-config:** leave out a shared task whose script the project lacks

## 3.1.0

This release has 3 new features, 2 fixes and 1 documentation change.

### New

- **test-runners:** add a jest runner, defineJestConfig and a dispatcher that picks the runner
- **formatters:** support Prettier and Biome as formatters and Biome as linter
- **docs-site:** optionally keep the repository's GitHub homepage pointing at the site

### Fixed

- **docs-site:** pass the script's arguments on to astro dev and astro preview
- **docs-site:** back off longer on a transient external link failure, and cap the probes per host

### Documentation

- **site:** show the package logo as the splash hero image

## 3.0.0

This release has 1 breaking change. 1 maintenance commit (tests, build, CI, refactoring, dependencies) is not listed.

### Breaking changes

- **eslint-config:** let dprint own layout and keep only the stylistic rules it cannot express

## 2.2.0

This release has 1 new feature and 2 fixes.

### New

- **eslint-config:** fix a boolean literal ternary branch in TypeScript

### Fixed

- **docs-site:** never link a type declared in a module the owning site does not document
- **nano-staged:** batch the staged paths so a large commit fits the command line

## 2.1.0

This release has 1 new feature and 2 documentation changes.

### New

- **commitlint:** declare config-conventional and export commitlintConfig

### Documentation

- link the documentation site from the README
- cite obsidian-dataview's declarations as the validated example

## 2.0.0

This release has 1 breaking change, 1 new feature and 1 documentation change.

### Breaking changes

- **eslint:** register the in-house rules under the typescript-dev-toolkit namespace

### New

- **docs-site:** add the shared documentation-site builder and this package's site

### Documentation

- mark plugin names as code in AGENTS.md and comments

## 1.3.1

This release has 1 fix.

### Fixed

- **markdownlint:** skip linkinator when linkCheckExcludeGlobs leaves no file

## 1.3.0

This release has 3 new features and 1 fix.

### New

- **env-toggle:** export exitIfScriptDisabled for scripts outside wrapCliTask
- **markdownlint:** let lint() exclude globs from its linkinator pass
- **git:** export readIndexContent to read a staged blob as raw bytes

### Fixed

- **cli-utils:** exit with process.exitCode when a task returns nothing

## 1.2.0

This release has 1 new feature.

### New

- **library-build:** give each module and declaration only the globals it needs

## 1.1.0

This release has 1 new feature and 1 fix.

### New

- **linters:** tell a crashed ESLint apart from lint findings

### Fixed

- **library-build:** reference a directives-only declaration from every subpath, not the root barrel

## 1.0.0

- Initial release as a standalone repository: the package moved out of the [`obsidian-dev-utils`](https://github.com/mnaoumov/obsidian-dev-utils) workspace with its history, and its version line restarts at `1.0.0`
