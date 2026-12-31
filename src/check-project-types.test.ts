import type {
  CompilerOptions,
  Diagnostic,
  FormatDiagnosticsHost,
  ParseConfigFileHost,
  ParsedCommandLine,
  SourceFile,
  System
} from 'typescript';

import { strictProxy } from '@mnaoumov/typescript-test-toolkit/strict-proxy';
import {
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rm,
  writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { stripVTControlCharacters } from 'node:util';
import { DiagnosticCategory } from 'typescript';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import type { CheckProjectTypesParams } from './check-project-types.ts';

import {
  checkProjectTypes,
  parseTsConfig,
  toCanonical
} from './check-project-types.ts';

const {
  mockFormatDiagnostic,
  mockFormatDiagnostics,
  mockGetParsedCommandLineOfConfigFile,
  mockSys
} = vi.hoisted(() => ({
  mockFormatDiagnostic: vi.fn<(diagnostic: Diagnostic, host: FormatDiagnosticsHost) => string>(),
  mockFormatDiagnostics: vi.fn<(diagnostics: readonly Diagnostic[], host: FormatDiagnosticsHost) => string>(),
  mockGetParsedCommandLineOfConfigFile: vi.fn<
    (configFileName: string, optionsToExtend: CompilerOptions | undefined, host: ParseConfigFileHost) => ParsedCommandLine | undefined
  >(),
  mockSys: {
    fileExists: vi.fn<(path: string) => boolean>(),
    getCurrentDirectory: vi.fn<() => string>(),
    newLine: '\n',
    readDirectory: vi.fn<System['readDirectory']>(),
    readFile: vi.fn<(path: string) => string | undefined>(),
    useCaseSensitiveFileNames: true
  }
}));

vi.mock('typescript', async (importOriginal) => {
  const actual = await importOriginal<typeof import('typescript')>();
  return {
    ...actual,
    formatDiagnostic: mockFormatDiagnostic,
    formatDiagnostics: mockFormatDiagnostics,
    getParsedCommandLineOfConfigFile: mockGetParsedCommandLineOfConfigFile,
    sys: mockSys
  };
});

beforeEach(() => {
  vi.resetAllMocks();
  mockSys.useCaseSensitiveFileNames = true;
  mockSys.newLine = '\n';
  mockSys.getCurrentDirectory.mockReturnValue('/cwd');
  mockFormatDiagnostic.mockReturnValue('formatted-diagnostic');
  mockFormatDiagnostics.mockReturnValue('formatted-diagnostics');
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('toCanonical', () => {
  it('should lowercase and normalize separators on a case-insensitive file system', () => {
    mockSys.useCaseSensitiveFileNames = false;
    expect(toCanonical(String.raw`C:\Foo\Bar.TS`)).toBe('c:/foo/bar.ts');
  });

  it('should preserve case but normalize separators on a case-sensitive file system', () => {
    mockSys.useCaseSensitiveFileNames = true;
    expect(toCanonical(String.raw`C:\Foo\Bar.TS`)).toBe('C:/Foo/Bar.TS');
  });
});

describe('checkProjectTypes', () => {
  let folder = '';

  beforeEach(async () => {
    const temporaryFolder = await mkdtemp(join(await realpath(tmpdir()), 'check-project-types-'));
    folder = temporaryFolder.replaceAll('\\', '/');
    await mkdir(join(folder, 'node_modules/broken'), { recursive: true });
    await writeFile(join(folder, 'node_modules/broken/package.json'), JSON.stringify({ name: 'broken', types: './index.d.ts', version: '1.0.0' }));
    await writeFile(join(folder, 'main.ts'), 'import * as broken from \'broken\';\n\nexport const copy: unknown = broken;\n');
    await writeTsConfig({});
  });

  afterEach(async () => {
    await rm(folder, { force: true, recursive: true });
  });

  it('should ignore an error in a dependency but count it', async () => {
    await writeDependency('export declare const value: Missing;\n');

    expect(checkFolder()).toBe(true);
    expect(getOutput()).toBe('Ignored 1 diagnostic(s) outside the validated set.\n');
  });

  it('should print the ignored diagnostics when isVerbose is true', async () => {
    await writeDependency('export declare const value: Missing;\n');

    expect(checkFolder({ isVerbose: true })).toBe(true);
    expect(getOutput()).toMatch(/^Ignored 1 diagnostic\(s\) outside the validated set\.\nnode_modules\/broken\/index\.d\.ts:1:29 - error TS2304: /);
  });

  it('should print only the count when isVerbose is true but nothing is ignored', async () => {
    await writeDependency('export declare const value: string;\n');

    expect(checkFolder({ isVerbose: true })).toBe(true);
    expect(getOutput()).toBe('Ignored 0 diagnostic(s) outside the validated set.\n');
  });

  it('should report an error in an own declaration file, which skipLibCheck hides', async () => {
    await writeDependency('export declare const value: string;\n');
    await writeFile(join(folder, 'own.d.ts'), 'export declare const own: Missing;\n');

    expect(checkFolder()).toBe(false);
    expect(getOutput()).toMatch(/^own\.d\.ts:1:27 - error TS2304: Cannot find name 'Missing'\./);
  });

  it('should report an own type error although a dependency has a syntax error', async () => {
    await writeDependency('export declare const = ;\n');
    await writeFile(join(folder, 'own.d.ts'), 'export declare const own: Missing;\n');

    expect(checkFolder()).toBe(false);
    expect(getOutput()).toContain('own.d.ts:1:27 - error TS2304: ');
    expect(getOutput()).toContain('Ignored 1 diagnostic(s) outside the validated set.\n');
  });

  it('should accept a composite config that emits only declarations, and write no file', async () => {
    await writeDependency('export declare const value: string;\n');
    await writeTsConfig({ composite: true, emitDeclarationOnly: true });

    expect(checkFolder()).toBe(true);
    const files = await readdir(folder);
    expect(new Set(files)).toEqual(new Set(['main.ts', 'node_modules', 'tsconfig.json']));
  });

  it('should report a declaration that cannot be emitted when the config emits declarations', async () => {
    await writeDependency('export declare const value: string;\n');
    await writeTsConfig({ declaration: true });
    await writeFile(join(folder, 'main.ts'), 'export const Holder = class {\n  private secret = 1;\n};\n');

    expect(checkFolder()).toBe(false);
    expect(getOutput()).toContain('error TS4094: ');
  });

  it('should report an option the compiler no longer accepts', async () => {
    await writeDependency('export declare const value: string;\n');
    await writeTsConfig({ baseUrl: '.' });

    expect(checkFolder()).toBe(false);
    expect(getOutput()).toContain('error TS5102: ');
  });

  it('should report a config that includes no file', async () => {
    await rm(join(folder, 'main.ts'));

    expect(checkFolder()).toBe(false);
    expect(getOutput()).toContain('error TS18003: ');
  });

  function checkFolder(params: Pick<CheckProjectTypesParams, 'isVerbose'> = {}): boolean {
    return checkProjectTypes({
      ...params,
      shouldKeepFile: (fileName) => fileName.startsWith(`${folder}/`) && !fileName.includes('/node_modules/'),
      tsConfigPath: join(folder, 'tsconfig.json')
    });
  }

  function getOutput(): string {
    return stripVTControlCharacters(vi.mocked(process.stdout.write).mock.calls.map(([text]) => String(text)).join(''));
  }

  async function writeDependency(content: string): Promise<void> {
    await writeFile(join(folder, 'node_modules/broken/index.d.ts'), content);
  }

  async function writeTsConfig(compilerOptions: Record<string, unknown>): Promise<void> {
    await writeFile(
      join(folder, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: { module: 'nodenext', skipLibCheck: true, strict: true, types: [], ...compilerOptions },
        include: ['*.ts']
      })
    );
  }
});

describe('parseTsConfig', () => {
  it('should return resolved file names and options, wiring the host to ts.sys', () => {
    mockSys.fileExists.mockReturnValue(true);
    mockSys.readFile.mockReturnValue('{}');
    mockSys.readDirectory.mockReturnValue([]);
    mockGetParsedCommandLineOfConfigFile.mockImplementation((configFileName, _optionsToExtend, host) => {
      expect(configFileName).toBe('/root/tsconfig.json');
      host.fileExists('/root/a.ts');
      host.getCurrentDirectory();
      host.readDirectory('/root', ['.ts'], [], ['**/*'], 1);
      host.readFile('/root/tsconfig.json');
      expect(host.useCaseSensitiveFileNames).toBe(true);
      return strictProxy<ParsedCommandLine>({
        errors: [],
        fileNames: ['/root/a.ts'],
        options: { strict: true }
      });
    });

    const result = parseTsConfig('/root/tsconfig.json');

    expect(result).toEqual({ fileNames: ['/root/a.ts'], options: { strict: true } });
    expect(mockSys.fileExists).toHaveBeenCalledWith('/root/a.ts');
    expect(mockSys.readDirectory).toHaveBeenCalledWith('/root', ['.ts'], [], ['**/*'], 1);
    expect(mockSys.readFile).toHaveBeenCalledWith('/root/tsconfig.json');
    expect(mockSys.getCurrentDirectory).toHaveBeenCalled();
  });

  it('should throw via onUnRecoverableConfigFileDiagnostic when the host reports a fatal config error', () => {
    const diagnostic = createDiagnostic({ category: DiagnosticCategory.Error, fileName: '/root/tsconfig.json' });
    mockFormatDiagnostic.mockReturnValue('unrecoverable config error');
    mockGetParsedCommandLineOfConfigFile.mockImplementation((_configFileName, _optionsToExtend, host) => {
      host.onUnRecoverableConfigFileDiagnostic(diagnostic);
    });

    expect(() => parseTsConfig('/root/tsconfig.json')).toThrow('unrecoverable config error');
    expect(mockFormatDiagnostic).toHaveBeenCalledWith(diagnostic, expect.anything());
  });

  it('should throw when the config cannot be parsed', () => {
    mockGetParsedCommandLineOfConfigFile.mockReturnValue(undefined);

    expect(() => parseTsConfig('/root/tsconfig.json')).toThrow('Failed to parse TypeScript config: /root/tsconfig.json');
  });

  it('should throw when the parsed config contains errors', () => {
    const diagnostic = createDiagnostic({ category: DiagnosticCategory.Error, fileName: '/root/tsconfig.json' });
    mockFormatDiagnostics.mockImplementation((_diagnostics, host) => {
      expect(host.getCanonicalFileName('/root/A.ts')).toBe('/root/A.ts');
      expect(host.getCurrentDirectory()).toBe('/cwd');
      expect(host.getNewLine()).toBe('\n');
      return 'config-errors';
    });
    mockGetParsedCommandLineOfConfigFile.mockReturnValue(strictProxy<ParsedCommandLine>({
      errors: [diagnostic],
      fileNames: [],
      options: {}
    }));

    expect(() => parseTsConfig('/root/tsconfig.json')).toThrow('Errors while parsing TypeScript config /root/tsconfig.json:\nconfig-errors');
  });
});

interface CreateDiagnosticParams {
  readonly category: DiagnosticCategory;
  readonly fileName?: string;
}

function createDiagnostic(params: CreateDiagnosticParams): Diagnostic {
  return strictProxy<Diagnostic>({
    category: params.category,
    file: params.fileName === undefined ? undefined : strictProxy<SourceFile>({ fileName: params.fileName })
  });
}
