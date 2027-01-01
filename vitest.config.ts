import {
  DEFAULT_VITEST_TEST_EXCLUDE,
  defineLibraryVitestConfig
} from './src/test-runners/vitest-config.ts';

const ESLINT_TYPECHECK_TEST_FILES = 'src/linters/eslint-rules/*.test.ts';
const INTEGRATION_TEST_FILES = 'src/**/*.integration.test.ts';

// The unit tests that build a real TypeScript or ts-morph program, esbuild bundle or resvg image, or spawn a Node
// process per case (the pack smoke's probes). Each takes seconds
// alone and went past a 30 s per-test override when a release ran on a machine other work held at 100% CPU, so they
// run in a project of their own with a budget sized for that load and no more than two workers.
const SLOW_TEST_FILES = [
  'src/bundlers/esbuild-impl/preprocess-plugin.test.ts',
  'src/bundlers/esbuild-impl/svelte-preprocessor.test.ts',
  'src/check-project-types.test.ts',
  'src/docs-site/api-doc-*.test.ts',
  'src/docs-site/api-docs.test.ts',
  'src/docs-site/docs-snippets.test.ts',
  'src/docs-site/og-image-renderer-hash.test.ts',
  'src/docs-site/og-image.test.ts',
  'src/docs-site/og-images*.test.ts',
  'src/library-build.test.ts',
  'src/native-typescript.test.ts',
  'src/pack-smoke.test.ts'
];
const SLOW_TEST_MAX_WORKERS = 2;
const SLOW_TEST_GROUP_ORDER = 1;

// The type-aware `@typescript-eslint/rule-tester` cases build programs, so these files run one at a time in a shared
// worker; see docs/agents/unit-tests.md on the isolated root folder that keeps those programs small.
const ESLINT_TYPECHECK_GROUP_ORDER = 2;
const LOADED_MACHINE_TIMEOUT_IN_MILLISECONDS = 180_000;

export default defineLibraryVitestConfig({
  projects: [
    {
      test: {
        environment: 'node',
        exclude: [...DEFAULT_VITEST_TEST_EXCLUDE, INTEGRATION_TEST_FILES, ESLINT_TYPECHECK_TEST_FILES, ...SLOW_TEST_FILES],
        include: ['src/**/*.test.ts'],
        name: 'unit-tests',
        setupFiles: []
      }
    },
    {
      test: {
        environment: 'node',
        exclude: [...DEFAULT_VITEST_TEST_EXCLUDE, INTEGRATION_TEST_FILES],
        // A file that builds its program once in a `beforeAll` needs the same budget there.
        hookTimeout: LOADED_MACHINE_TIMEOUT_IN_MILLISECONDS,
        include: SLOW_TEST_FILES,
        maxWorkers: SLOW_TEST_MAX_WORKERS,
        name: 'unit-tests:slow',
        sequence: {
          groupOrder: SLOW_TEST_GROUP_ORDER
        },
        setupFiles: [],
        testTimeout: LOADED_MACHINE_TIMEOUT_IN_MILLISECONDS
      }
    },
    {
      test: {
        environment: 'node',
        exclude: [...DEFAULT_VITEST_TEST_EXCLUDE],
        include: [ESLINT_TYPECHECK_TEST_FILES],
        isolate: false,
        maxWorkers: 1,
        name: 'unit-tests:eslint-typecheck',
        sequence: {
          groupOrder: ESLINT_TYPECHECK_GROUP_ORDER
        },
        setupFiles: [],
        testTimeout: LOADED_MACHINE_TIMEOUT_IN_MILLISECONDS
      }
    },
    {
      test: {
        environment: 'node',
        exclude: [...DEFAULT_VITEST_TEST_EXCLUDE],
        // Real tool round trips that type-check, format or spawn a test runner. A release preflight on a loaded machine
        // took 40.3 s for a case that runs in 4.5 s alone, so tests and hooks (which build fixtures and programs) get the
        // loaded-machine budget; see docs/agents/unit-tests.md.
        hookTimeout: LOADED_MACHINE_TIMEOUT_IN_MILLISECONDS,
        include: [INTEGRATION_TEST_FILES],
        name: 'integration-tests',
        setupFiles: [],
        testTimeout: LOADED_MACHINE_TIMEOUT_IN_MILLISECONDS
      }
    },
    {
      test: {
        environment: 'node',
        exclude: [...DEFAULT_VITEST_TEST_EXCLUDE],
        // This package's own documentation checks; outside `src/`, so outside the coverage gate. They build programs over
        // the whole package and scan every guide, so they get the loaded-machine budget the slow project has.
        include: ['scripts/**/*.test.ts'],
        name: 'unit-tests:scripts',
        setupFiles: [],
        testTimeout: LOADED_MACHINE_TIMEOUT_IN_MILLISECONDS
      }
    }
  ]
});
