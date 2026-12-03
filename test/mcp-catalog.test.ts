import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Command } from 'commander';
import { commandTools, toArgv } from '../src/mcp/catalog.ts';

test('every command becomes a tool and arguments map back to the CLI', () => {
  const p = new Command();
  p.command('run').description('run').requiredOption('--app <name>', 'app').option('--project <name...>', 'projects').option('--headed', 'show').action(() => undefined);
  const data = p.command('data');
  data.command('seed <name>').requiredOption('--app <name>', 'app').action(() => undefined);
  p.command('hook <e>', { hidden: true }).action(() => undefined);
  const tools = commandTools(p);
  assert.deepEqual(tools.map((t) => t.name), ['qeh_run', 'qeh_data_seed']);
  const run = tools[0]!;
  assert.deepEqual(run.inputSchema.required, ['app']);
  assert.deepEqual(toArgv(run, { app: 'shop', project: ['chromium'], headed: true, approve: ['approve:x'], extra: ['--debug'] }),
    ['--json', '--approve', 'approve:x', 'run', '--app', 'shop', '--project', 'chromium', '--headed', '--', '--debug']);
  assert.deepEqual(toArgv(tools[1]!, { name: 'reset', app: 'shop' }), ['--json', 'data', 'seed', 'reset', '--app', 'shop']);
});
