// The mocked copy below, so setting `exitCode` on it cannot fail the test run itself.
import process from 'node:process';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi
} from 'vitest';

import {
  CliTaskResult,
  cmdEscapeCommandLine as commandEscapeCommandLine,
  toBatchFileArguments,
  toCommandLine,
  wrapCliTask
} from './cli-utils.ts';

const { mockExistsSync, mockExit, mockStdoutWrite } = vi.hoisted(() => ({
  mockExistsSync: vi.fn<(path: string) => boolean>(),
  mockExit: vi.fn(),
  mockStdoutWrite: vi.fn()
}));

// `wrapCliTask()` consults the per-script off switch, which reads `.env` through `node:fs`. Pin it to
// absent so the suite never picks up a developer's real `.env`.
vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs')>()),
  existsSync: mockExistsSync
}));

vi.mock('node:process', async (importOriginal) => {
  const $module = await importOriginal<typeof import('node:process')>();
  return {
    ...$module,
    default: {
      ...$module,
      exit: mockExit,
      stdout: {
        ...$module.stdout,
        write: mockStdoutWrite
      }
    }
  };
});

describe('toCommandLine', () => {
  it.each([
    [['simple'], 'simple'],
    [['arg1', 'arg2'], 'arg1 arg2'],
    [['hello world'], '"hello world"'],
    [['say "hi"'], String.raw`"say \"hi\""`],
    [['line1\nline2'], '"line1\nline2"'],
    [['no-special'], 'no-special'],
    [[''], '""'],
    [['a', 'b c', 'd'], 'a "b c" d'],
    [['path\\'], 'path\\'],
    [['path with\\spaces\\'], String.raw`"path with\spaces\\"`],
    [['she said, "you had me at hello"'], String.raw`"she said, \"you had me at hello\""`]
  ])('should convert %j to %j', ($arguments: string[], expected: string) => {
    expect(toCommandLine($arguments)).toBe(expected);
  });
});

describe('toBatchFileArguments', () => {
  it.each([
    [['simple', 'path\\', '100%OS%', ''], String.raw`simple path\ 100%OS% ""`],
    [['a & b'], '"a & b"'],
    // Quoted although they have no whitespace, because the batch file would run what follows the operator.
    [['a&b', '(c)', 'a^b'], '"a&b" "(c)" "a^b"'],
    [['c:\\a&b\\'], String.raw`"c:\a&b\\"`],
    // The two inner quotes pair up, so the operator after them is inside a quoted section.
    [['say "hi" & bye'], String.raw`"say \"hi\" & bye"`],
    // An operator between the inner quotes is outside of one.
    [['say "hi & bye"'], String.raw`"say \"hi ^& bye\""`],
    // The closing quote has no pair, so it must not open a section.
    [['q"x & y', 'a & b'], String.raw`"q\"x ^& y^" "a & b"`],
    [['"'], String.raw`"\"^"`]
  ])('should convert %j to %j', ($arguments: string[], expected: string) => {
    expect(toBatchFileArguments($arguments)).toBe(expected);
  });
});

describe('cmdEscapeCommandLine', () => {
  it('should escape the metacharacters of a line with an unquoted program', () => {
    expect(commandEscapeCommandLine('echo "a & b" (c) 100%')).toBe('echo ^"a ^& b^" ^(c^) 100^%');
  });

  it('should keep the quotes of a quoted program and escape its arguments', () => {
    expect(commandEscapeCommandLine(String.raw`"C:\Program Files (x86)\a & b\node.exe" -p "1 & 2"`))
      .toBe(String.raw`"C:\Program Files (x86)\a & b\node.exe" -p ^"1 ^& 2^"`);
  });

  it('should close the quotes of a quoted program around a percent sign', () => {
    expect(commandEscapeCommandLine(String.raw`"C:\my %OS% dir\node.exe"`)).toBe(String.raw`"C:\my "^%"OS"^%" dir\node.exe"`);
  });

  it('should escape a lone argument, which starts with whitespace', () => {
    expect(commandEscapeCommandLine(' "a & b"')).toBe(' ^"a ^& b^"');
  });

  it('should escape a leading quote that is never closed', () => {
    expect(commandEscapeCommandLine('"a & b')).toBe('^"a ^& b');
  });
});

describe('CliTaskResult', () => {
  beforeEach(() => {
    mockExit.mockClear();
  });

  describe('factory methods', () => {
    it('should create Success without throwing', () => {
      expect(() => CliTaskResult.Success()).not.toThrow();
    });

    it('should create Failure without throwing', () => {
      expect(() => CliTaskResult.Failure()).not.toThrow();
    });

    it('should create FromExitCode without throwing', () => {
      expect(() => CliTaskResult.FromExitCode(0)).not.toThrow();
    });

    it('should create DoNotExit without throwing', () => {
      expect(() => CliTaskResult.DoNotExit()).not.toThrow();
    });
  });

  describe('throwOnFailure', () => {
    it('should not throw for a successful result', () => {
      expect(() => {
        CliTaskResult.Success().throwOnFailure();
      }).not.toThrow();
    });

    it('should throw when result is not successful', () => {
      expect(() => {
        CliTaskResult.Failure().throwOnFailure();
      }).toThrow('Task failed');
    });
  });

  describe('exit', () => {
    it('should exit with code 0 for Success', () => {
      CliTaskResult.Success().exit();
      expect(mockExit).toHaveBeenCalledWith(0);
    });

    it('should exit with code 1 for Failure', () => {
      CliTaskResult.Failure().exit();
      expect(mockExit).toHaveBeenCalledWith(1);
    });

    it('should exit with code 0 for FromExitCode(0)', () => {
      CliTaskResult.FromExitCode(0).exit();
      expect(mockExit).toHaveBeenCalledWith(0);
    });

    it('should exit with the specified exit code', () => {
      CliTaskResult.FromExitCode(42).exit();
      expect(mockExit).toHaveBeenCalledWith(42);
    });

    it('should not call process.exit for DoNotExit', () => {
      CliTaskResult.DoNotExit().exit();
      expect(mockExit).not.toHaveBeenCalled();
    });
  });

  describe('chain', () => {
    it('should return success when all tasks succeed', async () => {
      const results: string[] = [];
      await CliTaskResult.chain([
        (): CliTaskResult => {
          results.push('first');
          return CliTaskResult.Success();
        },
        (): CliTaskResult => {
          results.push('second');
          return CliTaskResult.Success();
        },
        (): CliTaskResult => {
          results.push('third');
          return CliTaskResult.Success();
        }
      ]);

      expect(results).toEqual(['first', 'second', 'third']);
    });

    it('should continue chain when Success is returned', async () => {
      const results: string[] = [];
      await CliTaskResult.chain([
        (): CliTaskResult => {
          results.push('first');
          return CliTaskResult.Success();
        },
        (): CliTaskResult => {
          results.push('second');
          return CliTaskResult.Success();
        }
      ]);

      expect(results).toEqual(['first', 'second']);
    });

    it('should stop at first failure', async () => {
      const results: string[] = [];
      await CliTaskResult.chain([
        (): CliTaskResult => {
          results.push('first');
          return CliTaskResult.Success();
        },
        (): CliTaskResult => {
          results.push('second');
          return CliTaskResult.Failure();
        },
        (): CliTaskResult => {
          results.push('third');
          return CliTaskResult.Success();
        }
      ]);

      expect(results).toEqual(['first', 'second']);
    });

    it('should treat Failure as not successful via chain', async () => {
      const results: string[] = [];
      await CliTaskResult.chain([
        (): CliTaskResult => {
          results.push('before');
          return CliTaskResult.Failure();
        },
        (): CliTaskResult => {
          results.push('after');
          return CliTaskResult.Success();
        }
      ]);

      expect(results).toEqual(['before']);
    });

    it('should treat FromExitCode(0) as successful via chain', async () => {
      const results: string[] = [];
      await CliTaskResult.chain([
        (): CliTaskResult => {
          results.push('first');
          return CliTaskResult.FromExitCode(0);
        },
        (): CliTaskResult => {
          results.push('second');
          return CliTaskResult.Success();
        }
      ]);

      expect(results).toEqual(['first', 'second']);
    });

    it('should treat FromExitCode(1) as not successful via chain', async () => {
      const results: string[] = [];
      await CliTaskResult.chain([
        (): CliTaskResult => {
          results.push('first');
          return CliTaskResult.FromExitCode(1);
        },
        (): CliTaskResult => {
          results.push('second');
          return CliTaskResult.Success();
        }
      ]);

      expect(results).toEqual(['first']);
    });

    it('should return success for empty task array', async () => {
      const result = await CliTaskResult.chain([]);
      const results: string[] = [];
      await CliTaskResult.chain([
        (): CliTaskResult => {
          results.push('after-empty');
          return result;
        },
        (): CliTaskResult => {
          results.push('continued');
          return CliTaskResult.Success();
        }
      ]);

      expect(results).toEqual(['after-empty', 'continued']);
    });

    it('should catch a throwing task and return failure', async () => {
      const results: string[] = [];
      await CliTaskResult.chain([
        (): never => {
          throw new Error('task exploded');
        },
        (): CliTaskResult => {
          results.push('should-not-run');
          return CliTaskResult.Success();
        }
      ]);

      expect(results).toEqual([]);
    });

    it('should treat a task returning void as success', async () => {
      const results: string[] = [];
      await CliTaskResult.chain([
        (): void => {
          results.push('void-task');
        },
        (): CliTaskResult => {
          results.push('next');
          return CliTaskResult.Success();
        }
      ]);

      expect(results).toEqual(['void-task', 'next']);
    });

    it('should treat DoNotExit as successful in a chain', async () => {
      const results: string[] = [];
      await CliTaskResult.chain([
        (): CliTaskResult => {
          results.push('doNotExit');
          return CliTaskResult.DoNotExit();
        },
        (): CliTaskResult => {
          results.push('next');
          return CliTaskResult.Success();
        }
      ]);

      expect(results).toEqual(['doNotExit', 'next']);
    });
  });
});

describe('wrapCliTask', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockExistsSync.mockReturnValue(false);
    // Pin the npm script name so the off-switch lookup cannot be influenced by the runner's own environment.
    vi.stubEnv('npm_lifecycle_event', undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('should exit with code 0 for a successful task', async () => {
    await wrapCliTask(() => CliTaskResult.Success());
    expect(mockExit).toHaveBeenCalledWith(0);
  });

  it('should exit with code 1 for a failed task', async () => {
    await wrapCliTask(() => CliTaskResult.Failure());
    expect(mockExit).toHaveBeenCalledWith(1);
  });

  it('should exit with the task exit code', async () => {
    await wrapCliTask(() => CliTaskResult.FromExitCode(42));
    expect(mockExit).toHaveBeenCalledWith(42);
  });

  it('should exit with code 0 for FromExitCode(0)', async () => {
    await wrapCliTask(() => CliTaskResult.FromExitCode(0));
    expect(mockExit).toHaveBeenCalledWith(0);
  });

  it('should exit with code 1 when the task throws', async () => {
    await wrapCliTask((): never => {
      throw new Error('boom');
    });
    expect(mockExit).toHaveBeenCalledWith(1);
  });

  it('should not call process.exit for DoNotExit', async () => {
    await wrapCliTask(() => CliTaskResult.DoNotExit());
    expect(mockExit).not.toHaveBeenCalled();
  });

  it('should treat a void-returning task as success', async () => {
    await wrapCliTask((): void => {
      // No return
    });
    expect(mockExit).toHaveBeenCalledWith(0);
  });

  describe('process.exitCode', () => {
    afterEach(() => {
      process.exitCode = undefined;
    });

    it('should exit with the exitCode a void-returning task set', async () => {
      await wrapCliTask((): void => {
        process.exitCode = 1;
      });
      expect(mockExit).toHaveBeenCalledWith(1);
    });

    it('should exit with code 0 when a void-returning task set exitCode to 0', async () => {
      await wrapCliTask((): void => {
        process.exitCode = 0;
      });
      expect(mockExit).toHaveBeenCalledWith(0);
    });

    it('should let a returned result win over exitCode', async () => {
      await wrapCliTask(() => {
        process.exitCode = 1;
        return CliTaskResult.FromExitCode(2);
      });
      expect(mockExit).toHaveBeenCalledWith(2);
    });
  });

  describe('per-script off switch', () => {
    it('should skip the task and exit 0 when the script switch is off', async () => {
      vi.stubEnv('npm_lifecycle_event', 'lint:md');
      vi.stubEnv('LINT_MD', '0');
      // `process.exit` never returns, so the stub must not either, or the task would run after it.
      mockExit.mockImplementationOnce(() => {
        throw new Error('process.exit');
      });
      const taskFunction = vi.fn(() => CliTaskResult.Failure());

      await expect(wrapCliTask(taskFunction)).rejects.toThrow('process.exit');

      expect(taskFunction).not.toHaveBeenCalled();
      expect(mockStdoutWrite).toHaveBeenCalledWith('Skipped (LINT_MD is off).\n');
      expect(mockExit).toHaveBeenCalledWith(0);
    });

    it('should run the task when the script switch is on', async () => {
      vi.stubEnv('npm_lifecycle_event', 'lint:md');
      vi.stubEnv('LINT_MD', '1');
      const taskFunction = vi.fn(() => CliTaskResult.Success());

      await wrapCliTask(taskFunction);

      expect(taskFunction).toHaveBeenCalledOnce();
      expect(mockStdoutWrite).not.toHaveBeenCalled();
    });

    it('should run the task when the script was not started through npm', async () => {
      vi.stubEnv('npm_lifecycle_event', undefined);
      const taskFunction = vi.fn(() => CliTaskResult.Success());

      await wrapCliTask(taskFunction);

      expect(taskFunction).toHaveBeenCalledOnce();
    });
  });
});
