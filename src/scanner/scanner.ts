import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import {
  CATEGORY_LABELS,
  SCAN_RULES,
  type FindingCategory,
  type FindingSeverity,
  type ScanRule,
} from './rules.js';

export interface ScanFinding {
  file: string;
  line: number;
  column: number;
  ruleId: string;
  category: FindingCategory;
  severity: FindingSeverity;
  description: string;
  snippet: string;
  match: string;
}

export interface ScanOptions {
  /** Directories to skip (matched by basename). */
  ignoreDirs?: string[];
  /** File extensions to include (lowercase with leading dot). */
  extensions?: string[];
  /** Custom rules override (defaults to SCAN_RULES). */
  rules?: readonly ScanRule[];
  /** Max file size in bytes to scan (defaults to 1 MB). */
  maxFileSizeBytes?: number;
}

export interface ScanSummary {
  targetDir: string;
  scannedAt: string;
  filesScanned: number;
  filesWithFindings: number;
  totalFindings: number;
  countsByCategory: Record<FindingCategory, number>;
  countsBySeverity: Record<FindingSeverity, number>;
  usesLicenseKeys: boolean;
  usesOverlayCheckout: boolean;
  hasWebhookHandler: boolean;
  estimatedComplexity: 'low' | 'medium' | 'high';
  findings: ScanFinding[];
}

export const DEFAULT_IGNORE_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  '.next',
  '.nuxt',
  '.svelte-kit',
  '.turbo',
  '.vercel',
  'coverage',
  'out',
  '.cache',
]);

export const DEFAULT_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.prisma',
  '.sql',
  '.html',
  '.yml',
  '.yaml',
  '.env',
]);

const SPECIAL_FILENAMES = new Set([
  '.env',
  '.env.example',
  '.env.local',
  '.env.local.example',
  '.env.sample',
  '.env.template',
]);

function shouldScanFile(fileName: string, extensions: Set<string>): boolean {
  const lower = fileName.toLowerCase();
  if (SPECIAL_FILENAMES.has(lower) || lower.startsWith('.env.')) {
    return true;
  }
  const ext = path.extname(lower);
  return extensions.has(ext);
}

async function collectFiles(
  rootDir: string,
  currentDir: string,
  ignoreDirs: Set<string>,
  extensions: Set<string>,
  acc: string[]
): Promise<void> {
  const entries = await fs.readdir(currentDir, { withFileTypes: true });

  for (const entry of entries) {
    const fullPath = path.join(currentDir, entry.name);
    if (entry.isDirectory()) {
      if (!ignoreDirs.has(entry.name)) {
        await collectFiles(rootDir, fullPath, ignoreDirs, extensions, acc);
      }
    } else if (entry.isFile()) {
      if (shouldScanFile(entry.name, extensions)) {
        acc.push(fullPath);
      }
    }
  }
}

function normalizeRelPath(rootDir: string, filePath: string): string {
  return path.relative(rootDir, filePath).split(path.sep).join('/');
}

function computeComplexity(
  filesWithFindings: number,
  totalFindings: number,
  usesLicenseKeys: boolean
): 'low' | 'medium' | 'high' {
  if (totalFindings >= 25 || filesWithFindings >= 8 || (usesLicenseKeys && totalFindings >= 12)) {
    return 'high';
  }
  if (totalFindings >= 8 || filesWithFindings >= 4 || usesLicenseKeys) {
    return 'medium';
  }
  return 'low';
}

export async function scanRepository(
  targetDir: string,
  options: ScanOptions = {}
): Promise<ScanSummary> {
  const resolvedRoot = path.resolve(targetDir);
  const stat = await fs.stat(resolvedRoot);
  if (!stat.isDirectory()) {
    throw new Error(`Target path is not a directory: ${resolvedRoot}`);
  }

  const ignoreDirs = options.ignoreDirs
    ? new Set(options.ignoreDirs)
    : DEFAULT_IGNORE_DIRS;
  const extensions = options.extensions
    ? new Set(options.extensions.map((e) => e.toLowerCase()))
    : DEFAULT_EXTENSIONS;
  const rules = options.rules ?? SCAN_RULES;
  const maxFileSizeBytes = options.maxFileSizeBytes ?? 1_048_576;

  const files: string[] = [];
  await collectFiles(resolvedRoot, resolvedRoot, ignoreDirs, extensions, files);
  files.sort();

  const findings: ScanFinding[] = [];
  const filesWithFindingsSet = new Set<string>();
  let filesScanned = 0;

  for (const filePath of files) {
    const fileStat = await fs.stat(filePath);
    if (fileStat.size > maxFileSizeBytes) {
      continue;
    }

    const relPath = normalizeRelPath(resolvedRoot, filePath);
    let content: string;
    try {
      content = await fs.readFile(filePath, 'utf8');
    } catch {
      continue;
    }

    // Skip binary files containing null bytes
    if (content.includes('\u0000')) {
      continue;
    }

    filesScanned += 1;
    const lines = content.split(/\r?\n/);

    for (let i = 0; i < lines.length; i += 1) {
      const lineText = lines[i] ?? '';
      if (lineText.trim().length === 0) {
        continue;
      }

      const seenOnLine = new Set<string>();

      for (const rule of rules) {
        if (rule.filePattern && !rule.filePattern.test(relPath)) {
          continue;
        }
        const match = rule.pattern.exec(lineText);
        if (!match) {
          continue;
        }

        const dedupeKey = `${rule.id}:${i + 1}`;
        if (seenOnLine.has(dedupeKey)) {
          continue;
        }
        seenOnLine.add(dedupeKey);

        filesWithFindingsSet.add(relPath);
        findings.push({
          file: relPath,
          line: i + 1,
          column: (match.index ?? 0) + 1,
          ruleId: rule.id,
          category: rule.category,
          severity: rule.severity,
          description: rule.description,
          snippet: lineText.trim().slice(0, 140),
          match: match[0],
        });
      }
    }
  }

  const countsByCategory: Record<FindingCategory, number> = {
    'sdk-import': 0,
    'checkout-url': 0,
    'webhook-endpoint': 0,
    'hmac-verification': 0,
    'customer-subscription-ids': 0,
    'license-key-api': 0,
    'env-config': 0,
  };

  const countsBySeverity: Record<FindingSeverity, number> = {
    high: 0,
    medium: 0,
    low: 0,
  };

  for (const finding of findings) {
    countsByCategory[finding.category] += 1;
    countsBySeverity[finding.severity] += 1;
  }

  const usesLicenseKeys = countsByCategory['license-key-api'] > 0;
  const usesOverlayCheckout = countsByCategory['checkout-url'] > 0;
  const hasWebhookHandler =
    countsByCategory['webhook-endpoint'] > 0 || countsByCategory['hmac-verification'] > 0;

  return {
    targetDir: resolvedRoot,
    scannedAt: new Date().toISOString(),
    filesScanned,
    filesWithFindings: filesWithFindingsSet.size,
    totalFindings: findings.length,
    countsByCategory,
    countsBySeverity,
    usesLicenseKeys,
    usesOverlayCheckout,
    hasWebhookHandler,
    estimatedComplexity: computeComplexity(
      filesWithFindingsSet.size,
      findings.length,
      usesLicenseKeys
    ),
    findings,
  };
}

export { CATEGORY_LABELS };
