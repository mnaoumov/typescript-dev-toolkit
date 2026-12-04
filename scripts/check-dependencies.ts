import { assertCleanDependencies } from '../src/check-dependencies.ts';
import { wrapCliTask } from '../src/cli-utils.ts';

await wrapCliTask(() => assertCleanDependencies());
