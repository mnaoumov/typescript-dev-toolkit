import type { TestCaseError } from '@typescript-eslint/rule-tester';

import { RuleTester } from '@typescript-eslint/rule-tester';
import {
  afterAll,
  describe,
  it
} from 'vitest';

import {
  CHILD_PROCESS_SHELL_MESSAGE_ID,
  noChildProcessShell
} from './no-child-process-shell.ts';
import { toRuleTesterModule } from './rule-tester-helper.ts';

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester();

function errorsFor(name: string): readonly TestCaseError<string>[] {
  return [{ data: { name }, messageId: CHILD_PROCESS_SHELL_MESSAGE_ID }];
}

ruleTester.run('no-child-process-shell', toRuleTesterModule(noChildProcessShell), {
  invalid: [
    { code: 'spawn(command, [], { cwd, shell: true });', errors: errorsFor('spawn') },
    { code: 'spawn(command, { shell: true });', errors: errorsFor('spawn') },
    { code: 'spawnSync(\'npm audit --json\', { encoding: \'utf-8\', shell: true });', errors: errorsFor('spawnSync') },
    { code: 'childProcess.spawnSync(command, { shell: \'/bin/bash\' });', errors: errorsFor('spawnSync') },
    { code: 'exec(command, { shell: \'pwsh\' }, callback);', errors: errorsFor('exec') },
    { code: 'execSync(command, { \'shell\': true });', errors: errorsFor('execSync') },
    { code: 'execFile(\'npm\', [\'view\', name], { shell: true }, callback);', errors: errorsFor('execFile') },
    { code: 'execFileSync(\'npm\', [\'install\'], { cwd: dir, shell: true, stdio: \'inherit\' });', errors: errorsFor('execFileSync') },
    { code: 'fork(modulePath, [], { shell: isWindows });', errors: errorsFor('fork') },
    { code: 'const options = { shell: true }; spawn(command, [], options);', errors: errorsFor('spawn') },
    { code: 'spawn(command, [], { ...base, shell: true });', errors: errorsFor('spawn') }
  ],
  valid: [
    'spawn(program, args, { cwd });',
    'spawn(program, args);',
    'spawnSync(program, args, { shell: false });',
    'spawnSync(program, args, { shell: undefined });',
    'execFileSync(\'git\', [\'status\'], { encoding: \'utf-8\' });',
    'spawn(command, [], getOptions());',
    'spawn(command, [], { ...shellOptions });',
    'spawn(command, [], { [shellKey]: true });',
    'spawn(command, [], { 1: true });',
    'function run(options: SpawnOptions): void { spawn(command, [], options); }',
    'let options = getOptions(); spawn(command, [], options);',
    'runner[\'spawn\'](command, { shell: true });',
    'launch(command, { shell: true });',
    'await exec([\'npm\', \'run\', \'build\']);',
    'const result = { shell: true };'
  ]
});
