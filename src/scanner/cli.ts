#!/usr/bin/env node
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { scanRepository } from './scanner.js';
import { generateAuditMarkdown } from './report.js';

interface CliArgs {
  targetDir: string;
  outputPath: string;
  json: boolean;
  quiet: boolean;
  help: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  let targetDir = '.';
  let outputPath = '';
  let json = false;
  let quiet = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg === '-h' || arg === '--help') {
      help = true;
    } else if (arg === '-o' || arg === '--output') {
      outputPath = argv[i + 1] ?? '';
      i += 1;
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '-q' || arg === '--quiet') {
      quiet = true;
    } else if (!arg.startsWith('-')) {
      targetDir = arg;
    }
  }

  const resolvedTarget = path.resolve(targetDir);
  const resolvedOutput = outputPath
    ? path.resolve(outputPath)
    : path.join(resolvedTarget, 'MIGRATION_AUDIT.md');

  return {
    targetDir: resolvedTarget,
    outputPath: resolvedOutput,
    json,
    quiet,
    help,
  };
}

function printHelp(): void {
  console.log(`
ls-audit — Lemon Squeezy Migration Code Auditor

Usage:
  ls-audit [target-directory] [options]

Options:
  -o, --output <path>   Output path for MIGRATION_AUDIT.md (default: <target>/MIGRATION_AUDIT.md)
  --json                Also print full JSON scan summary to stdout
  -q, --quiet           Suppress console summary output
  -h, --help            Show this help message
`.trim());
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printHelp();
    return;
  }

  const summary = await scanRepository(args.targetDir);
  const markdown = generateAuditMarkdown(summary);

  await fs.mkdir(path.dirname(args.outputPath), { recursive: true });
  await fs.writeFile(args.outputPath, markdown, 'utf8');

  if (args.json) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  if (!args.quiet) {
    console.log(`[ls-audit] Scanned ${summary.filesScanned} files in ${summary.targetDir}`);
    console.log(
      `[ls-audit] Found ${summary.totalFindings} Lemon Squeezy references across ${summary.filesWithFindings} files (complexity: ${summary.estimatedComplexity})`
    );
    if (summary.usesLicenseKeys) {
      console.log(
        '[ls-audit] NOTE: License-key API usage detected (Polar.sh native support or Paddle compatibility layer required).'
      );
    }
    console.log(`[ls-audit] Wrote audit report to ${args.outputPath}`);
  }
}

main().catch((err: unknown) => {
  console.error('[ls-audit] Error:', err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
