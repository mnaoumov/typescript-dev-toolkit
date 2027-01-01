#!/usr/bin/env node

// The `check-toolkits` command. The logic lives in `src/toolkit-check-cli.ts`, built into `dist/`.
import process from 'node:process';

import { runCheckToolkitsCli } from '../dist/lib/esm/toolkit-check-cli.mjs';

process.exitCode = await runCheckToolkitsCli(process.argv.slice(2));
