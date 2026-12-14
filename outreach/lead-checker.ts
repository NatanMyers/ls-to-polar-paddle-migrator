#!/usr/bin/env node
/**
 * Polite, TOS-compliant public domain checker for Lemon Squeezy references.
 *
 * Compliance & Politeness Guarantees:
 * - Only fetches public HTML pages (`/` and optionally `/pricing`) via standard HTTP GET
 * - Checks `/robots.txt` before fetching and skips disallowed paths
 * - Identifies itself with a transparent User-Agent string
 * - Enforces sequential requests with a polite delay (default: 1500ms between domains)
 * - No login bypass, no headless scraping, no form submission, no aggressive crawling
 *
 * Usage:
 *   npx tsx outreach/lead-checker.ts --file outreach/sample-domains.txt --out outreach/results.json
 *   npx tsx outreach/lead-checker.ts example.com another-saas.io
 */
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

export interface DomainCheckResult {
  domain: string;
  checkedUrls: string[];
  usesLemonSqueezy: boolean;
  signals: string[];
  matchedUrls: string[];
  skippedByRobots: boolean;
  error: string | null;
}

interface SignalPattern {
  name: string;
  regex: RegExp;
}

const LS_SIGNALS: readonly SignalPattern[] = [
  { name: 'lemon.js', regex: /app\.lemonsqueezy\.com\/assets\/lemon\.js|\/lemon\.js\b/i },
  { name: 'lemonsqueezy.com-checkout', regex: /https?:\/\/[a-z0-9-]+\.lemonsqueezy\.com\/(?:buy|checkout)[^\s"'<>]*/i },
  { name: 'lemonsqueezy.com-link', regex: /https?:\/\/(?:[a-z0-9-]+\.)?lemonsqueezy\.com[^\s"'<>]*/i },
  { name: 'lemonsqueezy-button', regex: /lemonsqueezy-button|createLemonSqueezy|LemonSqueezy\.Url/i },
];

const USER_AGENT =
  'ls-to-polar-paddle-migrator-checker/1.0 (+https://github.com/NatanMyers/ls-to-polar-paddle-migrator; polite-public-check)';

function normalizeDomain(raw: string): string | null {
  const trimmed = raw.trim().replace(/^#.*$/, '').trim();
  if (!trimmed) return null;
  const cleaned = trimmed
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .toLowerCase();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(cleaned)) {
    return null;
  }
  return cleaned;
}

export function isPathDisallowedByRobots(robotsTxt: string, targetPath: string): boolean {
  const lines = robotsTxt.split(/\r?\n/);
  let appliesToWildcard = false;

  for (const rawLine of lines) {
    const line = rawLine.replace(/#.*$/, '').trim();
    if (!line) continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;

    const directive = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (directive === 'user-agent') {
      appliesToWildcard = value === '*';
    } else if (appliesToWildcard && directive === 'disallow' && value) {
      if (value === '/' || targetPath.startsWith(value)) {
        return true;
      }
    }
  }
  return false;
}

export function detectLemonSqueezyInHtml(html: string): {
  signals: string[];
  matchedUrls: string[];
} {
  const signals = new Set<string>();
  const matchedUrls = new Set<string>();

  for (const pattern of LS_SIGNALS) {
    const matches = html.match(new RegExp(pattern.regex.source, 'gi'));
    if (matches && matches.length > 0) {
      signals.add(pattern.name);
      for (const m of matches) {
        if (/^https?:\/\//i.test(m)) {
          matchedUrls.add(m.slice(0, 160));
        }
      }
    }
  }

  return {
    signals: Array.from(signals),
    matchedUrls: Array.from(matchedUrls),
  };
}

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'text/html,text/plain;q=0.9,*/*;q=0.1',
      },
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function checkPublicDomain(
  domain: string,
  options: { timeoutMs?: number; checkPricingPage?: boolean } = {}
): Promise<DomainCheckResult> {
  const timeoutMs = options.timeoutMs ?? 8000;
  const pathsToCheck = options.checkPricingPage === false ? ['/'] : ['/', '/pricing'];
  const baseUrl = `https://${domain}`;

  let robotsTxt = '';
  try {
    const robotsRes = await fetchWithTimeout(`${baseUrl}/robots.txt`, Math.min(timeoutMs, 4000));
    if (robotsRes.ok) {
      robotsTxt = await robotsRes.text();
    }
  } catch {
    // Missing or unreachable robots.txt — proceed politely on public landing page
  }

  const checkedUrls: string[] = [];
  const allSignals = new Set<string>();
  const allMatchedUrls = new Set<string>();
  let skippedByRobots = false;
  let lastError: string | null = null;

  for (const pagePath of pathsToCheck) {
    if (robotsTxt && isPathDisallowedByRobots(robotsTxt, pagePath)) {
      skippedByRobots = true;
      continue;
    }

    const url = `${baseUrl}${pagePath}`;
    try {
      const res = await fetchWithTimeout(url, timeoutMs);
      if (!res.ok) {
        if (pagePath === '/') {
          lastError = `HTTP ${res.status}`;
        }
        continue;
      }
      const contentType = res.headers.get('content-type') ?? '';
      if (!contentType.includes('text/html')) {
        continue;
      }

      checkedUrls.push(url);
      const html = await res.text();
      const detected = detectLemonSqueezyInHtml(html);
      for (const s of detected.signals) allSignals.add(s);
      for (const u of detected.matchedUrls) allMatchedUrls.add(u);

      if (allSignals.size > 0) {
        break; // Already confirmed on landing page; avoid unnecessary second request
      }
    } catch (err) {
      if (pagePath === '/') {
        lastError = err instanceof Error ? err.message : String(err);
      }
    }
  }

  return {
    domain,
    checkedUrls,
    usesLemonSqueezy: allSignals.size > 0,
    signals: Array.from(allSignals),
    matchedUrls: Array.from(allMatchedUrls),
    skippedByRobots,
    error: checkedUrls.length === 0 ? lastError : null,
  };
}

async function runCli(): Promise<void> {
  const argv = process.argv.slice(2);
  let inputFile = '';
  let outputFile = '';
  let delayMs = 1500;
  let checkPricingPage = true;
  const cliDomains: string[] = [];

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg === '--help' || arg === '-h') {
      console.log(`
lead-checker — Polite public Lemon Squeezy reference checker

Usage:
  npx tsx outreach/lead-checker.ts [domains...] [--file domains.txt] [--out results.json]

Options:
  --file <path>       Text/CSV file containing one domain per line
  --out <path>        Write JSON results to file
  --delay-ms <ms>     Polite delay between domains (default: 1500)
  --home-only         Only check "/" (skip "/pricing")
`.trim());
      return;
    } else if (arg === '--file') {
      inputFile = argv[i + 1] ?? '';
      i += 1;
    } else if (arg === '--out') {
      outputFile = argv[i + 1] ?? '';
      i += 1;
    } else if (arg === '--delay-ms') {
      delayMs = Math.max(500, Number(argv[i + 1] ?? 1500));
      i += 1;
    } else if (arg === '--home-only') {
      checkPricingPage = false;
    } else if (!arg.startsWith('-')) {
      cliDomains.push(arg);
    }
  }

  const rawList = [...cliDomains];
  if (inputFile) {
    const content = await fs.readFile(path.resolve(inputFile), 'utf8');
    for (const line of content.split(/\r?\n/)) {
      const firstCol = line.split(',')[0] ?? '';
      rawList.push(firstCol);
    }
  }

  const domains = Array.from(
    new Set(rawList.map(normalizeDomain).filter((d): d is string => d !== null))
  );

  if (domains.length === 0) {
    console.error('No valid domains provided. Pass domains as args or use --file <path>.');
    process.exitCode = 1;
    return;
  }

  console.log(
    `[lead-checker] Checking ${domains.length} public domain(s) politely (${delayMs}ms delay, robots.txt respected)...`
  );

  const results: DomainCheckResult[] = [];
  for (let i = 0; i < domains.length; i += 1) {
    const domain = domains[i]!;
    const res = await checkPublicDomain(domain, { checkPricingPage });
    results.push(res);

    const status = res.usesLemonSqueezy
      ? `MATCH (${res.signals.join(', ')})`
      : res.skippedByRobots
        ? 'SKIPPED (robots.txt)'
        : res.error
          ? `ERROR (${res.error})`
          : 'no LS signals';
    console.log(`  [${i + 1}/${domains.length}] ${domain} -> ${status}`);

    if (i < domains.length - 1) {
      await sleep(delayMs);
    }
  }

  const matches = results.filter((r) => r.usesLemonSqueezy);
  console.log(
    `\n[lead-checker] Done. Found ${matches.length}/${results.length} domain(s) referencing Lemon Squeezy.`
  );

  if (outputFile) {
    const outPath = path.resolve(outputFile);
    await fs.writeFile(outPath, JSON.stringify(results, null, 2), 'utf8');
    console.log(`[lead-checker] Saved JSON results to ${outPath}`);
  }
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]).endsWith(path.join('outreach', 'lead-checker.ts'));

if (isDirectExecution) {
  runCli().catch((err: unknown) => {
    console.error('[lead-checker] Fatal error:', err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
}
