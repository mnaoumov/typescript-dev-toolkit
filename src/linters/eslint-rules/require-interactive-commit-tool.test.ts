import type { TestCaseError } from '@typescript-eslint/rule-tester';

import { RuleTester } from '@typescript-eslint/rule-tester';
import {
  afterAll,
  describe,
  it
} from 'vitest';

import {
  COMMIT_TOOL_NOT_INTERACTIVE_MESSAGE_ID,
  requireInteractiveCommitTool
} from './require-interactive-commit-tool.ts';
import { toRuleTesterModule } from './rule-tester-helper.ts';

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester();

function errorsFor(tool: string): readonly TestCaseError<string>[] {
  return [{ data: { tool }, messageId: COMMIT_TOOL_NOT_INTERACTIVE_MESSAGE_ID }];
}

ruleTester.run('require-interactive-commit-tool', toRuleTesterModule(requireInteractiveCommitTool), {
  invalid: [
    { code: 'await exec(\'czg\');', errors: errorsFor('czg'), output: 'await exec(\'czg\', { isInteractive: true });' },
    { code: 'await execFromRoot(\'cz\');', errors: errorsFor('cz'), output: 'await execFromRoot(\'cz\', { isInteractive: true });' },
    {
      code: 'await execFromRoot(resolveToolCommand({ tool: \'czg\' }));',
      errors: errorsFor('czg'),
      output: 'await execFromRoot(resolveToolCommand({ tool: \'czg\' }), { isInteractive: true });'
    },
    {
      code: 'await exec([...resolveToolCommand({ cwd, tool: \'czg\' }), \'--alias\', name]);',
      errors: errorsFor('czg'),
      output: 'await exec([...resolveToolCommand({ cwd, tool: \'czg\' }), \'--alias\', name], { isInteractive: true });'
    },
    { code: 'toolkit.exec(\'npx --no -- git-cz\');', errors: errorsFor('git-cz'), output: 'toolkit.exec(\'npx --no -- git-cz\', { isInteractive: true });' },
    { code: 'exec([\'npx\', \'czg\'], {});', errors: errorsFor('czg'), output: 'exec([\'npx\', \'czg\'], { isInteractive: true });' },
    { code: 'exec(\'czg\', { cwd });', errors: errorsFor('czg'), output: 'exec(\'czg\', { isInteractive: true, cwd });' },
    { code: 'exec(\'czg\', { [key]: 1, cwd });', errors: errorsFor('czg'), output: 'exec(\'czg\', { isInteractive: true, [key]: 1, cwd });' },
    { code: 'exec(\'czg\', { isInteractive: false });', errors: errorsFor('czg'), output: 'exec(\'czg\', { isInteractive: true });' }
  ],
  valid: [
    'await exec(\'czg\', { isInteractive: true });',
    'await execFromRoot(resolveToolCommand({ tool: \'czg\' }), { cwd, isInteractive: true });',
    'exec(\'czg\', { isInteractive: isTerminal });',
    'exec(\'czg\', { ...interactiveOptions });',
    'exec(\'czg\', interactiveOptions);',
    'exec(\'git commit -m cz\');',
    'exec([\'eslint\', \'czg\']);',
    'exec([, 1]);',
    'exec(command);',
    'exec();',
    'execFromRoot(resolveToolCommand({ tool: \'eslint\' }));',
    'execFromRoot(resolveToolCommand({ cwd }));',
    'execFromRoot(resolveToolCommand(params));',
    'execFromRoot(getCommand({ tool: \'czg\' }));',
    'execSync(\'czg\', { stdio: \'inherit\' });',
    'runner[\'exec\'](\'czg\');'
  ]
});
