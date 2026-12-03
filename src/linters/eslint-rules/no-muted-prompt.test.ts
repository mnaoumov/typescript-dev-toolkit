import { RuleTester } from '@typescript-eslint/rule-tester';
import {
  afterAll,
  describe,
  it
} from 'vitest';

import {
  MUTED_PROMPT_MESSAGE_ID,
  noMutedPrompt
} from './no-muted-prompt.ts';
import { toRuleTesterModule } from './rule-tester-helper.ts';

RuleTester.afterAll = afterAll;
RuleTester.describe = describe;
RuleTester.it = it;

const ruleTester = new RuleTester();
const errors = [{ messageId: MUTED_PROMPT_MESSAGE_ID }] as const;

ruleTester.run('no-muted-prompt', toRuleTesterModule(noMutedPrompt), {
  invalid: [
    {
      code: 'const sink = new Writable({ write(chunk, encoding, callback) { callback(); } }); createInterface({ input: process.stdin, output: sink, terminal: true });',
      errors
    },
    {
      code: 'const sink = new Writable({ write(chunk, encoding, callback) { callback(); } }); createInterface({ input: process.stdin, output: sink });',
      errors
    },
    {
      code: 'const sink = new stream.Writable({ write(chunk, encoding, callback) { if (!muted) { process.stdout.write(chunk); } callback(); } }); readline.createInterface({ output: sink });',
      errors
    },
    {
      code: 'createInterface({ ...options, output: new Writable({ write(chunk, encoding, callback) { callback(2 * 2); /* * */ } }) });',
      errors
    },
    {
      code: 'createInterface(process.stdin, new Writable({ write }), undefined, true);',
      errors
    },
    {
      code: 'const rl = createInterface(process.stdin, process.stdout); rl._writeToOutput = () => undefined;',
      errors
    }
  ],
  valid: [
    'createInterface(process.stdin, process.stdout);',
    'createInterface();',
    'createInterface({ input: createReadStream(path) });',
    'createInterface({ \'output\': sink });',
    'createInterface({ output: sink });',
    'function ask(sink: Writable): void { createInterface({ output: sink }); }',
    'const sink = getSink(); createInterface({ output: sink });',
    'const sink = new Writable({ write }); createInterface({ input: process.stdin, output: sink, terminal: false });',
    'createInterface(process.stdin, new Writable({ write }), undefined, false);',
    'const sink = new Writable({ write(chunk, encoding, callback) { process.stdout.write(\'*\'); callback(); } }); createInterface({ output: sink });',
    'rl._writeToOutput = () => { process.stdout.write(`*`); };',
    'createInterface({ output: new Sink() });',
    'factory().createOther({ output: new Writable({ write }) });',
    'getFactory()({ output: new Writable({ write }) });'
  ]
});
