#!/usr/bin/env node
// Packs the harness into ~/.qeh/ so a workspace can be created from it without the npm registry:
//   npx --yes --package ~/.qeh/harshasuraweera-playwright-harness-<version>.tgz qeh init
// init then pins the workspace's harness dependency to that tarball (see localTarball in src/core/paths.ts).
import { execSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const dest = process.env.QEH_HOME ?? join(homedir(), '.qeh');
mkdirSync(dest, { recursive: true });
const { name, version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
execSync(`npm pack --pack-destination "${dest}"`, { stdio: ['ignore', 'ignore', 'inherit'] });
const tgz = join(dest, `${name.replace(/^@/, '').replace('/', '-')}-${version}.tgz`).replace(/\\/g, '/');
process.stdout.write(`\nPacked ${tgz}\n\nCreate a workspace in an empty folder with:\n  npx --yes --package ${tgz} qeh init --app <name> --url <base-url>\n`);
