#!/usr/bin/env node
// Packs the harness into ~/.qeh/ so a workspace can be created from it without the npm registry:
//   npx --yes --package ~/.qeh/qeh-core-<version>.tgz qeh init
// init then pins the workspace's @qeh/core to that tarball (see localTarball in src/commands/init.ts).
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const dest = process.env.QEH_HOME ?? join(homedir(), '.qeh');
mkdirSync(dest, { recursive: true });
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
execSync(`npm pack --pack-destination "${dest}"`, { stdio: ['ignore', 'ignore', 'inherit'] });
const tgz = join(dest, `qeh-core-${version}.tgz`).replace(/\\/g, '/');
process.stdout.write(`\nPacked ${tgz}\n\nCreate a workspace in an empty folder with:\n  npx --yes --package ${tgz} qeh init --app <name> --url <base-url>\n`);
