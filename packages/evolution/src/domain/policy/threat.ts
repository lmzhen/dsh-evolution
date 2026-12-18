/**
 * Legacy threat API retained for the frozen 0.70.1 surface. Pattern data and
 * scanning now come from the E2 shared threat catalog (one source of rules);
 * the old signatures, block messages and exemption hint stay byte-identical.
 */
import {
  DEFAULT_THREAT_MAX_SCAN_CHARS as E2_DEFAULT_THREAT_MAX_SCAN_CHARS,
  PATTERN_OVERLAP as E2_PATTERN_OVERLAP,
  scanText,
  type ThreatFinding as E2ThreatFinding,
} from '../../shared/threat.ts'

export const DEFAULT_THREAT_MAX_SCAN_CHARS = E2_DEFAULT_THREAT_MAX_SCAN_CHARS

export type ThreatScope = 'all' | 'context' | 'strict'

export interface ThreatFinding {
  label: string
  category: string
  scope: ThreatScope
  /** P1-1 (v19): `block` (default) refuses the write; `report` is an audit trail only. */
  severity?: 'block' | 'report'
}

export interface ScanOptions {
  /** Pattern labels to skip during this scan. */
  excludeLabels?: readonly string[]
}

const NO_SCAN_OPTIONS: ScanOptions = {}

export const PATTERN_OVERLAP = E2_PATTERN_OVERLAP

function toLegacyFinding(finding: E2ThreatFinding): ThreatFinding {
  return {
    label: finding.label,
    category: finding.category ?? 'unicode_obfuscation',
    scope: finding.scope ?? 'all',
    ...(finding.severity === undefined ? {} : { severity: finding.severity }),
  }
}

/**
 * Scan text at `scope` using the E2 catalog. Patterns are cumulative: `strict`
 * includes all scopes. `options.excludeLabels` removes matching patterns.
 */
export function scanThreats(text: string, scope: ThreatScope = 'strict', maxScanChars = DEFAULT_THREAT_MAX_SCAN_CHARS, options: ScanOptions = NO_SCAN_OPTIONS): ThreatFinding[] {
  return scanText(text, {
    scope,
    maxScanChars,
    exemptLabels: options.excludeLabels ?? [],
  }).map(toLegacyFinding)
}

/** Blocking policy: a finding blocks unless it is explicitly `report`-only. */
export function evaluateThreat(text: string, scope: ThreatScope = 'strict', maxScanChars = DEFAULT_THREAT_MAX_SCAN_CHARS, options: ScanOptions = NO_SCAN_OPTIONS): { blocked: boolean; findings: ThreatFinding[] } {
  const findings = scanThreats(text, scope, maxScanChars, options)
  return { blocked: findings.some(finding => finding.severity !== 'report'), findings }
}

/** User-facing block message for memory writes. */
export function scanMemoryThreats(
  text: string,
  maxScanChars = DEFAULT_THREAT_MAX_SCAN_CHARS,
  options: ScanOptions = NO_SCAN_OPTIONS,
): string | null {
  const { blocked, findings } = evaluateThreat(text, 'strict', maxScanChars, options)
  if (!blocked) return null
  const pattern = findings.find(f => f.category !== 'unicode_obfuscation')
  if (pattern) return `Blocked by security scan (${pattern.label}). Rephrase without instruction-like language.${THREAT_EXEMPTION_HINT}`
  return `Blocked by security scan: invisible or potentially malicious Unicode detected.${THREAT_EXEMPTION_HINT}`
}

/** User-facing block message for skill content writes. */
export function scanContentThreats(
  text: string,
  maxScanChars = DEFAULT_THREAT_MAX_SCAN_CHARS,
  options: ScanOptions = NO_SCAN_OPTIONS,
): string | null {
  const { blocked, findings } = evaluateThreat(text, 'strict', maxScanChars, options)
  if (!blocked) return null
  const pattern = findings.find(f => f.category !== 'unicode_obfuscation')
  if (pattern) return `Blocked by security scan (${pattern.label}). This content appears to contain potentially malicious instructions.${THREAT_EXEMPTION_HINT}`
  return `Blocked by security scan: invisible or potentially malicious Unicode detected. This content appears to contain potentially malicious instructions.${THREAT_EXEMPTION_HINT}`
}

/** Frozen user-facing suffix (old README env/dial reference wording preserved). */
export const THREAT_EXEMPTION_HINT = ' A deployment that needs a specific label can exempt it via threatExemptLabels (see the README env/dial reference).'
