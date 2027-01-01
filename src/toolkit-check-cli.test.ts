import process from 'node:process';
import {
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { ReleasePreflightProblem } from './release-preflight.ts';

import { runCheckToolkitsCli } from './toolkit-check-cli.ts';

const { mockGetToolingProblems } = vi.hoisted(() => ({
  mockGetToolingProblems: vi.fn<() => Promise<ReleasePreflightProblem[]>>()
}));

vi.mock('./release-preflight.ts', () => ({
  getToolingProblems: mockGetToolingProblems
}));

describe('runCheckToolkitsCli', () => {
  let stderr = '';
  let stdout = '';

  beforeEach(() => {
    vi.resetAllMocks();
    stderr = '';
    stdout = '';
    vi.spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      stderr += String(chunk);
      return true;
    });
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk) => {
      stdout += String(chunk);
      return true;
    });
  });

  it('should exit 0 when the preflight would find nothing', async () => {
    mockGetToolingProblems.mockResolvedValue([]);
    await expect(runCheckToolkitsCli([])).resolves.toBe(0);
    expect(stdout).toBe('check-toolkits: the release preflight would accept the installed toolkits.\n');
    expect(stderr).toBe('');
  });

  it('should exit 1 and number every problem with its fix', async () => {
    mockGetToolingProblems.mockResolvedValue([{ fix: 'do this.', problem: 'First.' }, { fix: 'do that.', problem: 'Second.' }]);
    await expect(runCheckToolkitsCli([])).resolves.toBe(1);
    expect(stderr).toBe(
      'check-toolkits: the release preflight would refuse this project: 2 problem(s).\n1. First. Fix: do this.\n2. Second. Fix: do that.\n'
    );
    expect(stdout).toBe('');
  });

  it.each([
    [new Error('no package.json'), 'no package.json\n'],
    ['odd', 'odd\n']
  ])('should exit 1 with the message when the check itself fails', async (error, message) => {
    mockGetToolingProblems.mockRejectedValue(error);
    await expect(runCheckToolkitsCli([])).resolves.toBe(1);
    expect(stderr).toBe(message);
  });

  it('should refuse an argument it does not know, checking nothing', async () => {
    await expect(runCheckToolkitsCli(['--fix', 'x'])).resolves.toBe(1);
    expect(stderr).toContain('unknown argument "--fix", "x"');
    expect(mockGetToolingProblems).not.toHaveBeenCalled();
  });

  it.each(['--help', '-h'])('should print the usage on %s, checking nothing', async (argument) => {
    await expect(runCheckToolkitsCli([argument, '--fix'])).resolves.toBe(0);
    expect(stdout).toContain('Usage: check-toolkits');
    expect(mockGetToolingProblems).not.toHaveBeenCalled();
  });
});
