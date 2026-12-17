import {
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import {
  syncGitHubRepoDescription,
  syncPackageJsonGitHubDescription
} from './github-repo-description.ts';

const { mockExecFromRoot, mockReadPackageJson } = vi.hoisted(() => ({
  mockExecFromRoot: vi.fn<(command: string[]) => Promise<string>>(),
  mockReadPackageJson: vi.fn()
}));

vi.mock('./root.ts', () => ({
  execFromRoot: mockExecFromRoot
}));

vi.mock('./npm.ts', () => ({
  readPackageJson: mockReadPackageJson
}));

const VIEW_COMMAND = ['gh', 'repo', 'view', '--json', 'description', '--jq', '.description'];

beforeEach(() => {
  vi.resetAllMocks();
});

describe('syncGitHubRepoDescription', () => {
  it('should leave a description that already matches alone', async () => {
    mockExecFromRoot.mockResolvedValueOnce('Generic tooling\n');
    const log = vi.fn();
    expect(await syncGitHubRepoDescription({ description: ' Generic tooling ', log })).toBe('unchanged');
    expect(mockExecFromRoot).toHaveBeenCalledTimes(1);
    expect(mockExecFromRoot).toHaveBeenCalledWith(VIEW_COMMAND, { isQuiet: true });
    expect(log).not.toHaveBeenCalled();
  });

  it('should set a description that differs', async () => {
    mockExecFromRoot.mockResolvedValueOnce('Old text').mockResolvedValueOnce('');
    const log = vi.fn();
    expect(await syncGitHubRepoDescription({ description: 'New text', log })).toBe('updated');
    expect(mockExecFromRoot).toHaveBeenLastCalledWith(['gh', 'repo', 'edit', '--description', 'New text'], { isQuiet: true });
    expect(log).toHaveBeenCalledWith('Set the GitHub repository description to "New text".');
  });

  it('should warn with the fixing command instead of throwing', async () => {
    mockExecFromRoot.mockResolvedValueOnce('Old text').mockRejectedValueOnce(new Error('HTTP 403'));
    const log = vi.fn();
    expect(await syncGitHubRepoDescription({ description: 'New "text"', log })).toBe('failed');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('HTTP 403'));
    expect(log).toHaveBeenCalledWith(expect.stringContaining('Set it with: gh repo edit --description "New \\"text\\""'));
  });

  it('should warn through console.warn by default', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(vi.fn());
    mockExecFromRoot.mockResolvedValueOnce('Old text').mockResolvedValueOnce('');
    expect(await syncGitHubRepoDescription({ description: 'New text' })).toBe('updated');
    expect(warn).toHaveBeenCalledWith('Set the GitHub repository description to "New text".');
    warn.mockRestore();
  });
});

describe('syncPackageJsonGitHubDescription', () => {
  it('should set the description from package.json', async () => {
    mockReadPackageJson.mockResolvedValue({ description: 'Generic tooling', name: 'pkg' });
    mockExecFromRoot.mockResolvedValueOnce('Old').mockResolvedValueOnce('');
    expect(await syncPackageJsonGitHubDescription({ log: vi.fn() })).toBe('updated');
    expect(mockExecFromRoot).toHaveBeenLastCalledWith(['gh', 'repo', 'edit', '--description', 'Generic tooling'], { isQuiet: true });
  });

  it('should skip a private package', async () => {
    mockReadPackageJson.mockResolvedValue({ description: 'A plugin', private: true });
    expect(await syncPackageJsonGitHubDescription()).toBe('skipped');
    expect(mockExecFromRoot).not.toHaveBeenCalled();
  });

  it.each([
    [{}],
    [{ description: ' '.repeat(3) }]
  ])('should skip a package without a description (%o)', async (packageJson) => {
    mockReadPackageJson.mockResolvedValue(packageJson);
    expect(await syncPackageJsonGitHubDescription()).toBe('skipped');
    expect(mockExecFromRoot).not.toHaveBeenCalled();
  });

  it('should warn when package.json cannot be read', async () => {
    mockReadPackageJson.mockRejectedValue(new Error('ENOENT'));
    const log = vi.fn();
    expect(await syncPackageJsonGitHubDescription({ log })).toBe('failed');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('ENOENT'));
  });
});
