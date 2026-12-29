#!/usr/bin/env node
// Fails fast and safely when a required backup value is missing.
// Prints the missing NAMES only: never a value.
import { missingConfig, REQUIRED_SECRETS, REQUIRED_VARS } from '../src/backup/config.js';

const missing = missingConfig(process.env);
if (missing.length) {
  console.error('Backup configuration incomplete. Missing:');
  for (const name of missing) {
    const kind = REQUIRED_SECRETS.includes(name) ? 'secret' : REQUIRED_VARS.includes(name) ? 'variable' : 'value';
    console.error(`  - ${name} (${kind})`);
  }
  console.error('Set them in Settings -> Secrets and variables -> Actions (Secrets for the three secrets, Variables for the two variables). See docs/BACKUPS.md.');
  process.exit(1);
}
console.log('Backup configuration complete: 3 secrets, 2 variables.');
