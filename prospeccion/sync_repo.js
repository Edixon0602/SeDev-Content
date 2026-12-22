#!/usr/bin/env node
'use strict';

const { execFileSync } = require('child_process');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');

function runGit(args) {
  return execFileSync('git', args, {
    cwd: ROOT_DIR,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  }).trim();
}

function main() {
  const dateArg = process.argv[2] || new Date().toISOString().slice(0, 10);

  // Stage ONLY prospeccion/ so unrelated work or secrets are never included
  runGit(['add', '--', 'prospeccion/']);

  let hasChanges = false;
  try {
    execFileSync('git', ['diff', '--cached', '--quiet'], { cwd: ROOT_DIR });
  } catch {
    hasChanges = true;
  }

  if (!hasChanges) {
    console.log('Sin cambios nuevos en prospeccion/ para subir.');
    return;
  }

  const branch = runGit(['branch', '--show-current']) || 'main';
  runGit(['commit', '-m', `outreach: batch ${dateArg}`]);
  runGit(['pull', '--rebase', '--autostash', 'origin', branch]);
  runGit(['push', 'origin', branch]);

  console.log(`Sincronizado prospeccion/ en origin/${branch} (outreach: batch ${dateArg}).`);
}

try {
  main();
} catch (err) {
  const stderr = err.stderr ? err.stderr.toString() : err.message;
  console.error('Error sincronizando prospeccion/ con GitHub:', stderr);
  process.exit(1);
}
