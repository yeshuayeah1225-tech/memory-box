#!/usr/bin/env node
// All upload traffic is intercepted by the acceptance fixture.
import { spawnSync } from 'node:child_process';
const result = spawnSync(process.execPath, [
  'node_modules/@playwright/test/cli.js', 'test',
  '--grep', 'keeps selection after interrupted upload|capacity preview|rejects extra selection|adds valid files|enforces per-file',
  '--workers=4', '--repeat-each=4', '--output=test-results/upload-load', '--reporter=list',
], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status ?? 1;
