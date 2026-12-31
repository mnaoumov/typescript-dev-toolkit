import dedent from 'dedent';
import {
  mkdir,
  mkdtemp,
  rm,
  writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { ExecResult } from './exec.ts';

import {
  assertCleanDependencies,
  DEPENDENCY_CHECK_EXCEPTIONS_FILE_NAME,
  evaluateFindings,
  findDependencyCheckRoot,
  findPackageLockFolders,
  formatDependencyCheckProblems,
  parseAuditReport,
  parseDependencyCheckExceptions,
  parseInstallScriptsList,
  parseNpmWarnings
} from './check-dependencies.ts';

const {
  mockExec,
  mockGetNonIgnoredFiles,
  mockGetRootFolder
} = vi.hoisted(() => ({
  mockExec: vi.fn<(command: string[], options: ExecCwdOptions) => Promise<ExecResult>>(),
  mockGetNonIgnoredFiles: vi.fn<() => Promise<null | string[]>>(),
  mockGetRootFolder: vi.fn<() => null | string>()
}));

vi.mock('./exec.ts', () => ({
  exec: mockExec
}));

vi.mock('./git.ts', () => ({
  getNonIgnoredFiles: mockGetNonIgnoredFiles
}));

vi.mock('./root.ts', () => ({
  getRootFolder: mockGetRootFolder
}));

const TODAY = new Date('2026-12-04T12:00:00Z');

interface AnswerParams {
  readonly audit: Record<string, string>;
  readonly dryRun?: Record<string, ExecResult>;
  readonly installScriptsList?: Record<string, ExecResult>;
}

interface ExecCwdOptions {
  readonly cwd: string;
}

interface UnreadCase {
  readonly expected: string;
  readonly name: string;
  readonly params: AnswerParams;
  readonly rootSetup?: 'prepare-script-and-node-modules' | 'prepare-script';
}

/**
 * `npm audit --json` from a lockfile with two advisories on `cross-spawn`, one on `minimatch` reached through `glob`
 * (which therefore names it by string only), and an advisory with no GitHub URL. Trimmed from a real run.
 */
const AUDIT_WITH_FINDINGS = JSON.stringify({
  auditReportVersion: 2,
  metadata: { vulnerabilities: { critical: 1, high: 1, moderate: 2, total: 4 } },
  vulnerabilities: {
    'cross-spawn': {
      name: 'cross-spawn',
      severity: 'critical',
      via: [
        {
          name: 'cross-spawn',
          severity: 'critical',
          source: 1_250_823,
          title: 'cross-spawn: Command injection on Windows when spawning batch files',
          url: 'https://github.com/advisories/GHSA-ghv9-86vm-4v8m'
        },
        {
          name: 'cross-spawn',
          severity: 'high',
          source: 1_251_546,
          title: 'cross-spawn: Argument injection on Windows via backslashes before a double quote',
          url: 'https://github.com/advisories/GHSA-m6qr-m48x-3xhh'
        }
      ]
    },
    'glob': {
      name: 'glob',
      severity: 'moderate',
      via: ['minimatch']
    },
    'legacy': {
      name: 'legacy',
      severity: 'moderate',
      via: [{ severity: 'moderate', source: 42, title: 'Old advisory', url: 'https://npmjs.com/advisories/42' }]
    },
    'minimatch': {
      name: 'minimatch',
      severity: 'moderate',
      via: [
        {
          name: 'minimatch',
          severity: 'moderate',
          source: 1_244_623,
          title: 'minimatch has potential denial of service via globparts amplification',
          url: 'https://github.com/advisories/GHSA-g3hv-75wg-m249'
        },
        null
      ]
    }
  }
});

const AUDIT_CLEAN = JSON.stringify({
  auditReportVersion: 2,
  metadata: { vulnerabilities: { total: 0 } },
  vulnerabilities: {}
});

/**
 * `npm audit --json` against an unreachable registry: npm prints this and exits 1.
 */
const AUDIT_UNREACHABLE = JSON.stringify({
  error: { detail: '', summary: '' },
  message: 'request to http://127.0.0.1:9/-/npm/v1/security/advisories/bulk failed, reason: connect ECONNREFUSED 127.0.0.1:9'
});

/**
 * `npm ci --dry-run` with npm 12 in a project whose install scripts no `allowScripts` entry covers.
 */
const DRY_RUN_WITH_WARNINGS = dedent`
  npm warn install-scripts 2 packages had install scripts blocked because they are not covered by allowScripts:
  npm warn install-scripts   dprint@0.66.1 (postinstall: node ./install.cjs)
  npm warn install-scripts   esbuild@0.28.2 (postinstall: node install.js)
  npm warn install-scripts
  npm warn install-scripts Run \`npm install-scripts ls\` to review, or \`npm install-scripts approve <pkg>\` to allow.
`;

/**
 * `npm ci --dry-run` in a project whose `overrides` force a peer past a dependency's range, trimmed from a real run.
 */
const DRY_RUN_WITH_PEER_OVERRIDES = dedent`
  npm warn ERESOLVE overriding peer dependency
  npm warn While resolving: @microsoft/eslint-plugin-sdl@1.1.0
  npm warn peer eslint@"^9" from @microsoft/eslint-plugin-sdl@1.1.0
  npm warn ERESOLVE overriding peer dependency
  npm warn While resolving: eslint-plugin-import@2.32.0
  npm warn peer eslint@"^2 || ^9" from eslint-plugin-import@2.32.0
  npm warn deprecated inflight@1.0.6: This module is not supported
  npm warn deprecated glob@7.2.3: Glob versions prior to v9 are no longer supported
  up to date in 3s
`;

const DRY_RUN_CLEAN = 'up to date in 2s';

/**
 * `npm install-scripts ls` with npm 12.2.1 in a project whose install scripts no `allowScripts` entry covers.
 */
const INSTALL_SCRIPTS_LIST_BLOCKED = dedent`
  2 packages have install scripts blocked because they are not covered by allowScripts:
    dprint@0.66.1 (postinstall: node ./install.cjs)
    esbuild@0.28.2 (postinstall: node install.js)

  Run \`npm install-scripts approve <pkg>\` to allow, or \`npm install-scripts deny <pkg>\` to deny.
`;

const INSTALL_SCRIPTS_LIST_CLEAN = 'No packages with unreviewed install scripts.';

function result(stdout: string, exitCode = 0, stderr = ''): ExecResult {
  return {
    exitCode,
    exitSignal: null,
    stderr,
    stdout
  };
}

describe('parseAuditReport', () => {
  it('should read every advisory object, by GHSA id, and skip the string and null via entries', () => {
    const report = parseAuditReport(AUDIT_WITH_FINDINGS);
    expect(report.kind).toBe('read');
    expect(report.kind === 'read' && report.advisories.map((advisory) => `${advisory.id} ${advisory.packageName} ${advisory.severity}`)).toEqual([
      'GHSA-ghv9-86vm-4v8m cross-spawn critical',
      'GHSA-m6qr-m48x-3xhh cross-spawn high',
      'npm-42 legacy moderate',
      'GHSA-g3hv-75wg-m249 minimatch moderate'
    ]);
  });

  it('should read a clean report as no advisories', () => {
    expect(parseAuditReport(AUDIT_CLEAN)).toEqual({ advisories: [], kind: 'read' });
  });

  it('should fill in what an advisory object leaves out', () => {
    const report = parseAuditReport(JSON.stringify({ vulnerabilities: { a: { via: [{}] }, b: {} } }));
    expect(report).toEqual({
      advisories: [{ id: 'npm-unknown', packageName: 'a', severity: 'unknown', title: '', url: '' }],
      kind: 'read'
    });
  });

  it('should report an unreachable endpoint as could-not-check, with npm\'s message', () => {
    expect(parseAuditReport(AUDIT_UNREACHABLE)).toEqual({
      kind: 'could-not-check',
      reason: 'request to http://127.0.0.1:9/-/npm/v1/security/advisories/bulk failed, reason: connect ECONNREFUSED 127.0.0.1:9'
    });
  });

  it('should report an error with no message as could-not-check', () => {
    expect(parseAuditReport(JSON.stringify({ error: {} }))).toEqual({
      kind: 'could-not-check',
      reason: 'npm audit returned an error with no message'
    });
  });

  it('should report output that is not JSON as could-not-check', () => {
    expect(parseAuditReport('npm error\nsomething broke\n')).toEqual({
      kind: 'could-not-check',
      reason: 'npm audit printed no JSON report: something broke'
    });
    expect(parseAuditReport('')).toEqual({
      kind: 'could-not-check',
      reason: 'npm audit printed no JSON report'
    });
  });
});

describe('parseNpmWarnings', () => {
  it('should read the blocked install scripts as one warning, without the prefix or the blank line', () => {
    expect(parseNpmWarnings(DRY_RUN_WITH_WARNINGS)).toEqual([
      dedent`
        install-scripts 2 packages had install scripts blocked because they are not covered by allowScripts:
        install-scripts   dprint@0.66.1 (postinstall: node ./install.cjs)
        install-scripts   esbuild@0.28.2 (postinstall: node install.js)
        install-scripts Run \`npm install-scripts ls\` to review, or \`npm install-scripts approve <pkg>\` to allow.
      `
    ]);
  });

  it('should split ERESOLVE reports and deprecations into one warning each', () => {
    expect(parseNpmWarnings(DRY_RUN_WITH_PEER_OVERRIDES)).toEqual([
      'ERESOLVE overriding peer dependency\nWhile resolving: @microsoft/eslint-plugin-sdl@1.1.0\npeer eslint@"^9" from @microsoft/eslint-plugin-sdl@1.1.0',
      'ERESOLVE overriding peer dependency\nWhile resolving: eslint-plugin-import@2.32.0\npeer eslint@"^2 || ^9" from eslint-plugin-import@2.32.0',
      'deprecated inflight@1.0.6: This module is not supported',
      'deprecated glob@7.2.3: Glob versions prior to v9 are no longer supported'
    ]);
  });

  it('should find nothing in a clean install', () => {
    expect(parseNpmWarnings(DRY_RUN_CLEAN)).toEqual([]);
  });
});

describe('parseInstallScriptsList', () => {
  it('should read the blocked install scripts as the one install-scripts warning npm ci prints', () => {
    expect(parseInstallScriptsList(INSTALL_SCRIPTS_LIST_BLOCKED)).toEqual([
      dedent`
        install-scripts 2 packages have install scripts blocked because they are not covered by allowScripts:
        install-scripts   dprint@0.66.1 (postinstall: node ./install.cjs)
        install-scripts   esbuild@0.28.2 (postinstall: node install.js)
        install-scripts Run \`npm install-scripts approve <pkg>\` to allow, or \`npm install-scripts deny <pkg>\` to deny.
      `
    ]);
  });

  it('should find nothing when no install script is blocked', () => {
    expect(parseInstallScriptsList(INSTALL_SCRIPTS_LIST_CLEAN)).toEqual([]);
  });
});

describe('parseDependencyCheckExceptions', () => {
  it('should read valid advisory and warning entries', () => {
    expect(parseDependencyCheckExceptions(
      JSON.stringify([
        { advisory: 'GHSA-aaaa-bbbb-cccc', expires: '2027-01-31', reason: 'No patched release', unknownKey: 1 },
        { expires: '2027-01-31', reason: 'Upstream peer range', warning: 'from @microsoft/eslint-plugin-sdl' }
      ]),
      'x.json'
    )).toEqual([
      { advisory: 'GHSA-aaaa-bbbb-cccc', expires: '2027-01-31', reason: 'No patched release' },
      { expires: '2027-01-31', reason: 'Upstream peer range', warning: 'from @microsoft/eslint-plugin-sdl' }
    ]);
  });

  it.each([
    ['{', 'x.json is not valid JSON.'],
    ['{}', 'x.json must hold a JSON array'],
    ['[null]', 'entry 0: name exactly one of "advisory"'],
    ['[{ "advisory": " " }]', 'entry 0: name exactly one of "advisory"'],
    ['[{ "advisory": "GHSA-a", "warning": "w" }]', 'entry 0: name exactly one of "advisory"'],
    ['[{ "advisory": "GHSA-a" }]', 'entry 0 (GHSA-a): "reason" must say why'],
    ['[{ "warning": "peer eslint" }]', 'entry 0 (peer eslint): "reason" must say why'],
    ['[{ "advisory": "GHSA-a", "reason": "r" }]', 'entry 0 (GHSA-a): "expires" must be a yyyy-MM-dd date'],
    ['[{ "advisory": "GHSA-a", "reason": "r", "expires": "next year" }]', '"expires" must be a yyyy-MM-dd date'],
    ['[{ "advisory": "GHSA-a", "reason": "r", "expires": "2027-13-45" }]', '"expires" must be a yyyy-MM-dd date']
  ])('should refuse %s', (content, message) => {
    expect(() => parseDependencyCheckExceptions(content, 'x.json')).toThrow(message);
  });
});

describe('evaluateFindings', () => {
  const advisoryFinding = {
    advisory: {
      id: 'GHSA-ghv9-86vm-4v8m',
      packageName: 'cross-spawn',
      severity: 'critical',
      title: 'Command injection',
      url: 'https://github.com/advisories/GHSA-ghv9-86vm-4v8m'
    },
    folder: '.'
  };
  const warningFinding = {
    folder: 'nested',
    warning: 'ERESOLVE overriding peer dependency\npeer eslint@"^9" from @microsoft/eslint-plugin-sdl@1.1.0'
  };

  it('should fail a finding no exception covers', () => {
    expect(evaluateFindings({ exceptions: [], findings: [advisoryFinding, warningFinding], today: TODAY }))
      .toEqual({ expired: [], uncovered: [advisoryFinding, warningFinding], unused: [] });
  });

  it('should pass findings live exceptions cover, by advisory id without regard to case and by warning text, up to the expiry day', () => {
    expect(evaluateFindings({
      exceptions: [
        { advisory: 'ghsa-ghv9-86vm-4v8m', expires: '2026-12-04', reason: 'r' },
        { expires: '2027-01-01', reason: 'r', warning: 'from @microsoft/eslint-plugin-sdl' }
      ],
      findings: [advisoryFinding, warningFinding],
      today: TODAY
    })).toEqual({ expired: [], uncovered: [], unused: [] });
  });

  it('should not let an advisory exception cover a warning, or a warning exception cover an advisory', () => {
    expect(evaluateFindings({ exceptions: [{ expires: '2027-01-01', reason: 'r', warning: 'cross-spawn' }], findings: [advisoryFinding], today: TODAY }).uncovered)
      .toEqual([advisoryFinding]);
    expect(evaluateFindings({ exceptions: [{ advisory: 'ERESOLVE', expires: '2027-01-01', reason: 'r' }], findings: [warningFinding], today: TODAY }).uncovered)
      .toEqual([warningFinding]);
  });

  it('should fail a finding whose only exception has expired', () => {
    expect(evaluateFindings({
      exceptions: [
        { advisory: 'GHSA-ghv9-86vm-4v8m', expires: '2026-12-03', reason: 'r' },
        { expires: '2026-12-03', reason: 'r', warning: 'eslint-plugin-sdl' }
      ],
      findings: [advisoryFinding, warningFinding],
      today: TODAY
    })).toEqual({ expired: [advisoryFinding, warningFinding], uncovered: [], unused: [] });
  });

  it('should fail a live exception that covers no finding, and ignore an expired one', () => {
    const live = { advisory: 'GHSA-aaaa-bbbb-cccc', expires: '2027-01-01', reason: 'r' };
    const liveWarning = { expires: '2027-01-01', reason: 'r', warning: 'nothing prints this' };
    expect(evaluateFindings({
      exceptions: [live, liveWarning, { advisory: 'GHSA-dddd-eeee-ffff', expires: '2026-01-01', reason: 'r' }],
      findings: [],
      today: TODAY
    })).toEqual({ expired: [], uncovered: [], unused: [live, liveWarning] });
  });
});

describe('formatDependencyCheckProblems', () => {
  it('should be empty when nothing was found', () => {
    expect(formatDependencyCheckProblems({ couldNotCheck: [], evaluated: { expired: [], uncovered: [], unused: [] } })).toBe('');
  });

  it('should name an unused warning exception by its text', () => {
    expect(formatDependencyCheckProblems({
      couldNotCheck: [],
      evaluated: { expired: [], uncovered: [], unused: [{ expires: '2027-01-01', reason: 'r', warning: 'peer eslint' }] }
    })).toContain('  warning "peer eslint" (expires 2027-01-01)');
  });
});
describe('findDependencyCheckRoot', () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it('should take the nearest package root and not ask git', async () => {
    mockGetRootFolder.mockReturnValue('/repo/pkg');
    await expect(findDependencyCheckRoot('/repo/pkg/src')).resolves.toBe('/repo/pkg');
    expect(mockExec).not.toHaveBeenCalled();
  });

  it('should fall back to the top of the git repository when no package.json is above the folder', async () => {
    mockGetRootFolder.mockReturnValue(null);
    mockExec.mockResolvedValue(result('/repo\n'));
    await expect(findDependencyCheckRoot('/repo/docs')).resolves.toBe('/repo');
    expect(mockExec).toHaveBeenCalledWith(['git', 'rev-parse', '--show-toplevel'], expect.objectContaining({ cwd: '/repo/docs' }));
  });

  it('should default to the current folder', async () => {
    mockGetRootFolder.mockReturnValue(null);
    mockExec.mockResolvedValue(result('/repo\n'));
    await expect(findDependencyCheckRoot()).resolves.toBe('/repo');
    expect(mockExec).toHaveBeenCalledWith(['git', 'rev-parse', '--show-toplevel'], expect.objectContaining({ cwd: process.cwd() }));
  });

  it('should find nothing outside a package and outside git', async () => {
    mockGetRootFolder.mockReturnValue(null);
    mockExec.mockResolvedValue(result('', 128, 'fatal: not a git repository'));
    await expect(findDependencyCheckRoot('/tmp')).resolves.toBeNull();
    mockExec.mockResolvedValue(result(''));
    await expect(findDependencyCheckRoot('/tmp')).resolves.toBeNull();
  });
});

describe('findPackageLockFolders', () => {
  let root: string;

  beforeEach(async () => {
    vi.resetAllMocks();
    root = await mkdtemp(join(tmpdir(), 'check-dependencies-'));
  });

  afterEach(async () => {
    await rm(root, { force: true, recursive: true });
  });

  it('should list the root first, then the nested folders in order, once each', async () => {
    mockGetNonIgnoredFiles.mockResolvedValue(['workflow-scripts/package-lock.json', 'docs/package-lock.json', 'package-lock.json', 'docs/package-lock.json']);
    await expect(findPackageLockFolders(root)).resolves.toEqual(['.', 'docs', 'workflow-scripts']);
    expect(mockGetNonIgnoredFiles).toHaveBeenCalledWith({ cwd: root, patterns: ['package-lock.json', '*/package-lock.json'] });
  });

  it('should ignore a file that only ends with the lockfile name', async () => {
    mockGetNonIgnoredFiles.mockResolvedValue(['docs/old-package-lock.json', 'a/package-lock.json']);
    await expect(findPackageLockFolders(root)).resolves.toEqual(['a']);
  });

  it('should fall back to the root lockfile outside git', async () => {
    mockGetNonIgnoredFiles.mockResolvedValue(null);
    await expect(findPackageLockFolders(root)).resolves.toEqual([]);
    await writeFile(join(root, 'package-lock.json'), '{}');
    await expect(findPackageLockFolders(root)).resolves.toEqual(['.']);
  });
});

describe('assertCleanDependencies', () => {
  let root: string;

  beforeEach(async () => {
    vi.resetAllMocks();
    root = await mkdtemp(join(tmpdir(), 'check-dependencies-'));
    mockGetRootFolder.mockReturnValue(root);
    mockGetNonIgnoredFiles.mockResolvedValue(['package-lock.json', 'nested/package-lock.json']);
  });

  afterEach(async () => {
    await rm(root, { force: true, recursive: true });
  });

  function answer(params: AnswerParams): void {
    mockExec.mockImplementation((command, options) => {
      const folder = options.cwd === root ? '.' : 'nested';
      if (command[1] === 'audit') {
        return Promise.resolve(result(params.audit[folder] ?? AUDIT_CLEAN, 0));
      }
      if (command[1] === 'install-scripts') {
        return Promise.resolve(params.installScriptsList?.[folder] ?? result(INSTALL_SCRIPTS_LIST_CLEAN));
      }
      return Promise.resolve(params.dryRun?.[folder] ?? result(DRY_RUN_CLEAN));
    });
  }

  function getAuditFolders(): string[] {
    return mockExec.mock.calls.filter(([command]) => command[1] === 'audit').map(([, options]) => options.cwd);
  }

  it('should pass when every package is clean', async () => {
    answer({ audit: {} });
    await expect(assertCleanDependencies({ today: TODAY })).resolves.toBeUndefined();
    expect(mockExec.mock.calls.map(([command, options]) => `${command.join(' ')} @ ${options.cwd}`)).toEqual([
      `npm audit --json @ ${root}`,
      `npm ci --dry-run --no-audit --no-fund @ ${root}`,
      `npm audit --json @ ${join(root, 'nested')}`,
      `npm ci --dry-run --no-audit --no-fund @ ${join(root, 'nested')}`
    ]);
  });

  it('should fail on an advisory in a nested package, naming the package and the folder', async () => {
    answer({ audit: { nested: AUDIT_WITH_FINDINGS } });
    await expect(assertCleanDependencies({ today: TODAY })).rejects.toThrow(
      /npm audit found 4 advisory finding\(s\):\n {2}GHSA-ghv9-86vm-4v8m \[critical\] cross-spawn in nested: cross-spawn: Command injection/
    );
  });

  it('should pass an advisory a live exception covers, and fail again once it expires', async () => {
    answer({ audit: { '.': parseAuditReportFixtureFor('GHSA-ghv9-86vm-4v8m') } });
    await writeFile(
      join(root, DEPENDENCY_CHECK_EXCEPTIONS_FILE_NAME),
      JSON.stringify([
        { advisory: 'GHSA-ghv9-86vm-4v8m', expires: '2027-01-31', reason: 'No patched release yet' }
      ])
    );
    await expect(assertCleanDependencies({ today: TODAY })).resolves.toBeUndefined();
    await expect(assertCleanDependencies({ today: new Date('2027-02-01T00:00:00Z') })).rejects.toThrow(
      'covered only by an expired exception'
    );
  });

  it('should fail on an exception that covers nothing', async () => {
    answer({ audit: {} });
    await writeFile(
      join(root, DEPENDENCY_CHECK_EXCEPTIONS_FILE_NAME),
      JSON.stringify([
        { advisory: 'GHSA-aaaa-bbbb-cccc', expires: '2027-01-31', reason: 'r' }
      ])
    );
    await expect(assertCleanDependencies({ today: TODAY })).rejects.toThrow(/cover no finding any more\. Remove them:\n {2}GHSA-aaaa-bbbb-cccc \(expires 2027-01-31\)/);
  });

  it('should fail on an npm warning from the install, naming the folder', async () => {
    answer({ audit: {}, dryRun: { nested: result('', 0, DRY_RUN_WITH_WARNINGS) } });
    await expect(assertCleanDependencies({ today: TODAY })).rejects.toThrow(/npm warns 1 time\(s\) during install:\n {2}nested: install-scripts 2 packages[^\n]*\n {4}install-scripts {3}dprint/);
  });

  it('should fail on a package that runs a script through jiti, naming the folder and the script', async () => {
    answer({ audit: {} });
    await mkdir(join(root, 'nested'));
    await writeFile(join(root, 'package.json'), JSON.stringify({ scripts: { build: 'node scripts/build.ts' } }));
    await writeFile(join(root, 'nested/package.json'), JSON.stringify({ scripts: { build: 'jiti scripts/build.ts' } }));

    await expect(assertCleanDependencies({ cwd: root, today: TODAY })).rejects.toThrow(/^`jiti` still runs .*\n {2}nested: package\.json scripts build\n/);
  });

  it('should pass a warning a live exception covers', async () => {
    answer({ audit: {}, dryRun: { nested: result(DRY_RUN_WITH_PEER_OVERRIDES) } });
    await writeFile(
      join(root, DEPENDENCY_CHECK_EXCEPTIONS_FILE_NAME),
      JSON.stringify([
        { expires: '2027-01-31', reason: 'Upstream peer range', warning: 'ERESOLVE overriding peer dependency' },
        { expires: '2027-01-31', reason: 'Upstream deprecation', warning: 'deprecated' }
      ])
    );
    await expect(assertCleanDependencies({ today: TODAY })).resolves.toBeUndefined();
  });

  it('should fail when the dry run itself fails', async () => {
    answer({ audit: {}, dryRun: { '.': result('', 1, 'npm error `npm ci` can only install packages when your package.json and package-lock.json are in sync.') } });
    await expect(assertCleanDependencies({ today: TODAY })).rejects.toThrow(
      'the root package: `npm ci --dry-run` exited with 1: npm error `npm ci` can only install packages'
    );
  });

  it('should report an unreachable endpoint as could-not-check, never as a pass', async () => {
    answer({ audit: { '.': AUDIT_UNREACHABLE } });
    await expect(assertCleanDependencies({ today: TODAY })).rejects.toThrow(
      /^Could not check the advisories, so this is neither a finding nor a pass:\n {2}the root package: request to/
    );
  });

  it('should ask the audit once more when it did not answer, and pass when the second answer is clean', async () => {
    answer({ audit: {} });
    mockExec.mockResolvedValueOnce(result(AUDIT_UNREACHABLE, 1));
    await expect(assertCleanDependencies({ today: TODAY })).resolves.toBeUndefined();
    expect(getAuditFolders()).toEqual([root, root, join(root, 'nested')]);
  });

  it('should give up on an audit that did not answer twice', async () => {
    answer({ audit: { '.': AUDIT_UNREACHABLE } });
    await expect(assertCleanDependencies({ today: TODAY })).rejects.toThrow('Could not check the advisories');
    expect(getAuditFolders()).toEqual([root, root, join(root, 'nested')]);
  });

  it.each<UnreadCase>([
    {
      expected: 'Could not check the advisories',
      name: 'an audit did not answer',
      params: { audit: { nested: AUDIT_UNREACHABLE } }
    },
    {
      expected: '`npm ci --dry-run` exited with 1',
      name: 'the dry run failed',
      params: { audit: {}, dryRun: { nested: result('', 1, 'npm error network') } }
    },
    {
      expected: '`npm ci --dry-run` exited with 1',
      name: 'the dry run failed where npm install-scripts ls answered',
      params: { audit: {}, dryRun: { '.': result('', 1, 'npm error network') } },
      rootSetup: 'prepare-script-and-node-modules'
    },
    {
      expected: '`npm install-scripts ls` exited with 1',
      name: 'npm install-scripts ls failed',
      params: { audit: {}, installScriptsList: { '.': result('', 1, 'npm error network') } },
      rootSetup: 'prepare-script-and-node-modules'
    },
    {
      expected: 'Could not check the blocked install scripts',
      name: 'the blocked install scripts could not be read',
      params: { audit: {} },
      rootSetup: 'prepare-script'
    }
  ])('should not call a live exception unused when $name', async ({ expected, params, rootSetup }) => {
    if (rootSetup) {
      await writeFile(join(root, 'package.json'), JSON.stringify({ scripts: { prepare: 'husky' } }));
    }
    if (rootSetup === 'prepare-script-and-node-modules') {
      await mkdir(join(root, 'node_modules'));
    }
    await writeFile(
      join(root, DEPENDENCY_CHECK_EXCEPTIONS_FILE_NAME),
      JSON.stringify([
        { advisory: 'GHSA-aaaa-bbbb-cccc', expires: '2027-01-31', reason: 'r' },
        { expires: '2027-01-31', reason: 'r', warning: 'peer eslint' }
      ])
    );
    answer(params);
    const error = await assertCleanDependencies({ today: TODAY }).catch((error_) => error_);
    expect(String(error)).toContain(expected);
    expect(String(error)).not.toContain('cover no finding any more');
  });

  it('should report every kind of problem in one error', async () => {
    answer({ audit: { '.': AUDIT_UNREACHABLE, 'nested': AUDIT_WITH_FINDINGS }, dryRun: { '.': result(DRY_RUN_WITH_WARNINGS) } });
    const error = await assertCleanDependencies({ today: TODAY }).catch((error_) => error_);
    expect(String(error)).toContain('npm audit found 4 advisory finding(s)');
    expect(String(error)).toContain('npm warns 1 time(s) during install');
    expect(String(error)).toContain('Could not check the advisories');
  });

  it('should default the date to today', async () => {
    answer({ audit: {} });
    await expect(assertCleanDependencies()).resolves.toBeUndefined();
  });

  it('should run the dry run with --ignore-scripts where the package has a prepare script, and read the blocked install scripts from npm install-scripts ls', async () => {
    await writeFile(join(root, 'package.json'), JSON.stringify({ scripts: { build: 'x', prepare: 'husky' } }));
    await mkdir(join(root, 'node_modules'));
    answer({ audit: {}, installScriptsList: { '.': result(INSTALL_SCRIPTS_LIST_BLOCKED) } });
    await expect(assertCleanDependencies({ today: TODAY })).rejects.toThrow(/npm warns 1 time\(s\) during install:\n {2}the root package: install-scripts 2 packages have[^\n]*\n {4}install-scripts {3}dprint/);
    expect(mockExec.mock.calls.map(([command, options]) => `${command.join(' ')} @ ${options.cwd}`)).toEqual([
      `npm audit --json @ ${root}`,
      `npm ci --dry-run --no-audit --no-fund --ignore-scripts @ ${root}`,
      `npm install-scripts ls @ ${root}`,
      `npm audit --json @ ${join(root, 'nested')}`,
      `npm ci --dry-run --no-audit --no-fund @ ${join(root, 'nested')}`
    ]);
  });

  it('should let the same warning exception cover the blocked install scripts read either way', async () => {
    await writeFile(join(root, 'package.json'), JSON.stringify({ scripts: { postinstall: 'x' } }));
    await mkdir(join(root, 'node_modules'));
    answer({ audit: {}, dryRun: { nested: result('', 0, DRY_RUN_WITH_WARNINGS) }, installScriptsList: { '.': result(INSTALL_SCRIPTS_LIST_BLOCKED) } });
    await writeFile(
      join(root, DEPENDENCY_CHECK_EXCEPTIONS_FILE_NAME),
      JSON.stringify([{ expires: '2027-01-31', reason: 'Prebuilt binaries', warning: 'esbuild@0.28.2 (postinstall: node install.js)' }])
    );
    await expect(assertCleanDependencies({ today: TODAY })).resolves.toBeUndefined();
  });

  it('should treat a binding.gyp as an install script of its own', async () => {
    await writeFile(join(root, 'binding.gyp'), '{}');
    await mkdir(join(root, 'node_modules'));
    answer({ audit: {} });
    await expect(assertCleanDependencies({ today: TODAY })).resolves.toBeUndefined();
    expect(mockExec).toHaveBeenCalledWith(['npm', 'install-scripts', 'ls'], expect.objectContaining({ cwd: root }));
  });

  it('should keep the plain dry run for a package.json with no install script, with no scripts, or unreadable', async () => {
    for (const content of [JSON.stringify({ scripts: { build: 'x' } }), JSON.stringify({ scripts: 'prepare' }), '{}', 'not json']) {
      mockExec.mockClear();
      await writeFile(join(root, 'package.json'), content);
      answer({ audit: {} });
      await expect(assertCleanDependencies({ today: TODAY })).resolves.toBeUndefined();
      expect(mockExec).toHaveBeenCalledWith(['npm', 'ci', '--dry-run', '--no-audit', '--no-fund'], expect.objectContaining({ cwd: root }));
      expect(mockExec).not.toHaveBeenCalledWith(['npm', 'install-scripts', 'ls'], expect.anything());
    }
  });

  it('should report the blocked install scripts as not checked when such a package has no node_modules', async () => {
    await writeFile(join(root, 'package.json'), JSON.stringify({ scripts: { prepare: 'husky' } }));
    answer({ audit: {} });
    await expect(assertCleanDependencies({ today: TODAY })).rejects.toThrow(
      /^Could not check the blocked install scripts, so this is neither a finding nor a pass:\n {2}the root package: its package\.json has an install lifecycle script[^\n]*\nRun `npm ci` in each folder named/
    );
    expect(mockExec).not.toHaveBeenCalledWith(['npm', 'install-scripts', 'ls'], expect.anything());
  });

  it('should fail when npm install-scripts ls itself fails', async () => {
    await writeFile(join(root, 'package.json'), JSON.stringify({ scripts: { prepare: 'husky' } }));
    await mkdir(join(root, 'node_modules'));
    answer({ audit: {}, installScriptsList: { '.': result('', 1, 'npm error Unknown command: "install-scripts"') } });
    await expect(assertCleanDependencies({ today: TODAY })).rejects.toThrow(
      'the root package: `npm install-scripts ls` exited with 1: npm error Unknown command: "install-scripts"'
    );
  });

  it('should check every nested package of a repository with no package.json at its top', async () => {
    mockGetRootFolder.mockReturnValue(null);
    mockGetNonIgnoredFiles.mockResolvedValue(['nested/package-lock.json']);
    mockExec.mockImplementation((command, options) => {
      if (command[0] === 'git') {
        return Promise.resolve(result(`${root}\n`));
      }
      expect(options.cwd).toBe(join(root, 'nested'));
      return Promise.resolve(result(command[1] === 'audit' ? AUDIT_CLEAN : DRY_RUN_CLEAN));
    });
    await expect(assertCleanDependencies({ today: TODAY })).resolves.toBeUndefined();
    expect(mockExec).toHaveBeenCalledTimes(3);
  });

  it('should throw outside a project', async () => {
    mockGetRootFolder.mockReturnValue(null);
    mockExec.mockResolvedValue(result('', 128, 'fatal: not a git repository'));
    await expect(assertCleanDependencies()).rejects.toThrow('Could not find the project root');
  });
});

function parseAuditReportFixtureFor(id: string): string {
  return JSON.stringify({
    vulnerabilities: {
      x: { via: [{ name: 'x', severity: 'high', source: 1, title: 't', url: `https://github.com/advisories/${id}` }] }
    }
  });
}
