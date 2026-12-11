export {
  CATEGORY_LABELS,
  SCAN_RULES,
  type FindingCategory,
  type FindingSeverity,
  type ScanRule,
} from './rules.js';
export {
  DEFAULT_EXTENSIONS,
  DEFAULT_IGNORE_DIRS,
  scanRepository,
  type ScanFinding,
  type ScanOptions,
  type ScanSummary,
} from './scanner.js';
export { generateAuditMarkdown } from './report.js';
