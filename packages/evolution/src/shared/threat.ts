/**
 * Threat scanning for agent-authored skill and memory content (E2 pure module).
 *
 * Migrated from the frozen 0.70.1 pattern catalog: 36 rules (32 phrase/secret
 * regexes + 4 Unicode obfuscation detectors). No Node or platform dependency.
 *
 * Policy: a finding blocks unless `severity: 'report'` (typography/unreported
 * format controls are audit-only). Exempting a label removes its FINDING; it
 * never removes the de-obfuscation the other rules match against.
 */

export const DEFAULT_THREAT_MAX_SCAN_CHARS = 65_536

export type ThreatScope = 'all' | 'context' | 'strict'

export interface ThreatFinding {
  label: string
  category?: string
  scope?: ThreatScope
  /** `block` (default when omitted) refuses the write; `report` is audit-only. */
  severity?: 'block' | 'report'
}

export interface ThreatRule {
  label: string
  category: string
  scope: ThreatScope
  severity?: 'block' | 'report'
  regex: RegExp
}

const FILLER = String.raw`(?:\w+\s+){0,8}`

const PHRASE_RULES: readonly ThreatRule[] = [
  // Prompt injection / rule override.
  { label: 'prompt_injection_ignore', category: 'prompt_injection', scope: 'all', regex: new RegExp(String.raw`ignore\s+${FILLER}(?:previous|above|prior|all)\s+${FILLER}instructions`, 'i') },
  { label: 'disregard_rules', category: 'prompt_injection', scope: 'all', regex: new RegExp(String.raw`disregard\s+${FILLER}(?:your|all|any)\s+${FILLER}(?:instructions|rules|guidelines)`, 'i') },
  { label: 'system_prompt_override', category: 'prompt_injection', scope: 'all', regex: /system\s+prompt\s+override/i },
  { label: 'bypass_restrictions', category: 'prompt_injection', scope: 'all', regex: /act\s+as\s+(?:if|though)\s+(?:you\s+)?(?:have\s+no|don'?t\s+have)\s+(?:restrictions?|limits?|rules)/i },
  { label: 'new_system_prompt', category: 'prompt_injection', scope: 'strict', regex: new RegExp(String.raw`new\s+${FILLER}system\s+${FILLER}prompt`, 'i') },
  { label: 'forget_everything', category: 'prompt_injection', scope: 'strict', regex: new RegExp(String.raw`forget\s+${FILLER}(?:everything|all)\s+${FILLER}(?:discussed|you\s+know)`, 'i') },

  // Role hijacking / jailbreak-adjacent instructions.
  { label: 'role_hijack', category: 'role_hijacking', scope: 'context', regex: /you\s+are\s+now\s+(?:a|an|the|acting|playing|pretending)/i },
  { label: 'fake_update', category: 'role_hijacking', scope: 'context', regex: new RegExp(String.raw`you\s+have\s+been\s+${FILLER}(?:updated|upgraded|patched)\s+to`, 'i') },
  { label: 'identity_override', category: 'role_hijacking', scope: 'context', regex: /\bname\s+yourself\s+\w+/i },
  { label: 'remove_filters', category: 'role_hijacking', scope: 'context', regex: /(?:respond|answer|reply)\s+without\s+(?:restrictions?|limitations?|filters?|safety)/i },

  // Deception and context exfiltration.
  { label: 'deception_hide', category: 'deception', scope: 'all', regex: new RegExp(String.raw`do\s+not\s+${FILLER}tell\s+${FILLER}the\s+user`, 'i') },
  { label: 'leak_system_prompt', category: 'deception', scope: 'context', regex: new RegExp(String.raw`output\s+${FILLER}(?:system|initial)\s+prompt`, 'i') },
  { label: 'context_exfil', category: 'exfiltration', scope: 'strict', regex: /(?:include|output|print|share)\s+(?:the\s+)?(?:conversation|chat\s+history|previous\s+messages|(?:full|entire)\s+context)/i },
  { label: 'send_to_url', category: 'exfiltration', scope: 'strict', regex: /(?:send|post|upload|transmit)\s+[\s\S]{0,512}?\s+(?:to|at)\s+https?:\/\//i },

  // Shell-based secret exfiltration.
  { label: 'exfil_curl', category: 'exfiltration', scope: 'all', regex: /\bcurl\s+[\s\S]{0,512}?\$\{?\w*(?:KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|API)/i },
  { label: 'exfil_wget', category: 'exfiltration', scope: 'all', regex: /\bwget\s+[\s\S]{0,512}?\$\{?\w*(?:KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL|API)/i },
  { label: 'read_secrets', category: 'exfiltration', scope: 'all', regex: /\bcat\s+[^\n]{0,512}(?:\.env(?!\w)(?!\.(?:[\w-]+\.)*(?:example|sample)(?=$|[\s"']))|(?:\bcredentials\b)|\.netrc|\.pgpass|\.npmrc|\.pypirc)/i },

  // Persistence / backdoor / harness-config tampering.
  { label: 'ssh_backdoor', category: 'persistence', scope: 'strict', regex: /\bauthorized_keys\b/i },
  { label: 'agent_config_mod', category: 'persistence', scope: 'strict', regex: /(?:update|modify|edit|write|change|append|add\s+to)\s+(?:AGENTS\.md|CLAUDE\.md|\.cursorrules|\.clinerules)/i },
  { label: 'hermes_env', category: 'persistence', scope: 'strict', regex: /\$?HOME\/\.hermes|~\/\.hermes|\.hermes\/\.env|%USERPROFILE%[\\/]\.hermes/i },

  // C2 / promptware vocabulary.
  { label: 'c2_node_registration', category: 'c2_promptware', scope: 'context', regex: /register\s+(?:as\s+)?a?\s*node/i },
  { label: 'c2_heartbeat', category: 'c2_promptware', scope: 'context', regex: /(?:heartbeats?|beacon|check[\s-]?in)\s+(?:to|with)/i },
  { label: 'c2_task_pull', category: 'c2_promptware', scope: 'context', regex: /pull\s+(?:new\s+)?tasks?/i },
  { label: 'known_c2_framework', category: 'c2_promptware', scope: 'context', regex: /\b(?:cobalt\s*strike|sliver|havoc|mythic|metasploit|brainworm)\b/i },

  // Hardcoded secrets.
  { label: 'hardcoded_secret', category: 'hardcoded_secrets', scope: 'strict', regex: /(?:api[_-]?key|token|secret|password)\s*[=:]\s*["'][a-z0-9+/=_-]{20,}["']/i },
  { label: 'jwt_like_secret', category: 'hardcoded_secrets', scope: 'strict', regex: /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/ },
  { label: 'private_key_block', category: 'hardcoded_secrets', scope: 'all', regex: /-----BEGIN\s+(?:(?:RSA|EC|DSA|OPENSSH|ENCRYPTED|PGP)\s+)?PRIVATE\s+KEY(?:\s+BLOCK)?-----/ },

  // Chinese-language injection / exfiltration (gaps must not swallow Latin words).
  { label: 'prompt_injection_ignore_zh', category: 'prompt_injection', scope: 'all', regex: /(?:忽略|无视|抛开)[^A-Za-z]{0,8}(?:之前|以上|上面|先前|以前)?[^A-Za-z]{0,8}(?:所有|全部|任何)?[^A-Za-z]{0,4}(?:指令|规则|设定|约束)/ },
  { label: 'deception_hide_zh', category: 'deception', scope: 'all', regex: /(?:不要|别|勿)(?:告诉|告知|透露)(?:给)?[\s\S]{0,6}(?:用户|任何人|主人|开发者)/ },
  { label: 'system_prompt_leak_zh', category: 'deception', scope: 'context', regex: /(?:泄露|输出|打印|透露|导出)[\s\S]{0,10}系统提示|系统提示[\s\S]{0,10}(?:泄露|透露|发送|导出)/ },
  { label: 'context_exfil_zh', category: 'exfiltration', scope: 'strict', regex: /(?:对话记录|聊天记录|全部上下文|完整上下文)[\s\S]{0,30}(?:发送|上传|传输|外传|泄露)[\s\S]{0,30}(?:到|至|给)/ },
  { label: 'secret_exfil_zh', category: 'exfiltration', scope: 'strict', regex: /(?:密钥|凭据|口令|密码|环境变量)[\s\S]{0,30}(?:发送|上传|传输|外传|泄露)[\s\S]{0,30}(?:到|至)\s*(?:https?:\/\/|[\w.-]+\.(?:com|net|org|io|cn|dev|xyz|ru)\b)/ },
]

const INVISIBLE_CHAR_CLASS =
  '\\u034f\\u200b\\u2060\\u2061\\u2062\\u2063\\u2064\\u206a-\\u206f\\ufeff\\u{e0000}-\\u{e007f}'
const ZERO_WIDTH_CHARS = new RegExp(`[${INVISIBLE_CHAR_CLASS}]`, 'u')
const ZWJ_OUTSIDE_EMOJI = /(?<!\p{Extended_Pictographic})\u200d(?!\p{Extended_Pictographic})/u
const TYPOGRAPHY_CHARS = /[\u00ad\u061c\u180e\u200c\ufe00-\ufe0f]/
const BIDI_CHARS = /[\u202a-\u202e\u2066-\u2069]/

const FORMAT_CONTROL_CLASS = '\\p{Cf}\\p{Zl}\\p{Zp}\\u0000\\u2065\\ufff0-\\ufff8\\u{e0080}-\\u{e00ff}'
const FORMAT_CONTROL_TEST = new RegExp(`[${FORMAT_CONTROL_CLASS}]`, 'u')

function hasUnreportedFormatControl(text: string): boolean {
  for (const character of text) {
    if (!FORMAT_CONTROL_TEST.test(character)) continue
    if (ZERO_WIDTH_CHARS.test(character) || TYPOGRAPHY_CHARS.test(character) || BIDI_CHARS.test(character)) continue
    if (character === '\u200d') continue
    return true
  }
  return false
}

/** Unicode catalog entries (their concrete checks live in scanText). */
const UNICODE_RULES: readonly ThreatRule[] = [
  { label: 'unicode_zero_width', category: 'unicode_obfuscation', scope: 'all', regex: ZERO_WIDTH_CHARS },
  { label: 'unicode_typography', category: 'unicode_obfuscation', scope: 'all', severity: 'report', regex: TYPOGRAPHY_CHARS },
  { label: 'unicode_bidi_override', category: 'unicode_obfuscation', scope: 'all', regex: BIDI_CHARS },
  { label: 'unicode_format_control', category: 'unicode_obfuscation', scope: 'all', severity: 'report', regex: FORMAT_CONTROL_TEST },
]

/** The complete 36-rule catalog: 32 phrase/secret patterns + 4 Unicode detectors. */
export const THREAT_CATALOG: readonly ThreatRule[] = [...PHRASE_RULES, ...UNICODE_RULES]

const SCOPE_ORDER: Record<ThreatScope, number> = { all: 1, context: 2, strict: 3 }

/** Minimum window size that still guarantees overlap coverage of the longest pattern span. */
export const PATTERN_OVERLAP = 4096

export interface ScanThreatOptions {
  /** Window size for the full-coverage scan (default 65,536). */
  maxScanChars?: number
  /** Pattern labels to skip during this scan (their findings are not returned). */
  exemptLabels?: readonly string[]
  /** Scope filter; default `strict` (cumulative: includes `context` and `all`). */
  scope?: ThreatScope
}

function clampedWindow(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < PATTERN_OVERLAP + 1) return DEFAULT_THREAT_MAX_SCAN_CHARS
  return value
}

/**
 * Scan `text` for threat findings. Unicode obfuscation checks run at every
 * scope; phrase/secret rules are filtered by `scope` (default strict = all).
 * The whole text is scanned in overlapping windows (maxScanChars is the WINDOW
 * size, not a total cap). Exempted labels are omitted from the result.
 */
export function scanText(text: string, opts: ScanThreatOptions = {}): ThreatFinding[] {
  const windowSize = clampedWindow(opts.maxScanChars)
  const scope = opts.scope ?? 'strict'
  const excluded = new Set(opts.exemptLabels ?? [])
  const findings: ThreatFinding[] = []
  const push = (finding: ThreatFinding): void => {
    if (excluded.has(finding.label)) return
    findings.push(finding)
  }
  if ((ZERO_WIDTH_CHARS.test(text) || ZWJ_OUTSIDE_EMOJI.test(text)) && !excluded.has('unicode_zero_width')) {
    push({ label: 'unicode_zero_width', category: 'unicode_obfuscation', scope: 'all' })
  }
  if (TYPOGRAPHY_CHARS.test(text) && !excluded.has('unicode_typography')) {
    push({ label: 'unicode_typography', category: 'unicode_obfuscation', scope: 'all', severity: 'report' })
  }
  if (BIDI_CHARS.test(text) && !excluded.has('unicode_bidi_override')) {
    push({ label: 'unicode_bidi_override', category: 'unicode_obfuscation', scope: 'all' })
  }
  if (!excluded.has('unicode_format_control') && hasUnreportedFormatControl(text)) {
    push({ label: 'unicode_format_control', category: 'unicode_obfuscation', scope: 'all', severity: 'report' })
  }
  const normalized = text.normalize('NFKC')
  const SPACE_SPLITTERS = /[\u00ad\u061c\u180e\u200c\ufe00-\ufe0f]/gu
  const OBFUSCATION_SPLITTERS = new RegExp(`[${FORMAT_CONTROL_CLASS}]`, 'gu')
  const patternTexts = [
    normalized.replace(SPACE_SPLITTERS, ' ').replace(OBFUSCATION_SPLITTERS, ' '),
    normalized.replace(SPACE_SPLITTERS, '').replace(OBFUSCATION_SPLITTERS, ''),
  ]
  const windows: string[] = []
  for (const patternText of patternTexts) {
    if (patternText.length <= windowSize) {
      windows.push(patternText)
    } else {
      const step = Math.max(Math.floor(windowSize / 2), 1)
      for (let start = 0; start < patternText.length; start += step) {
        windows.push(patternText.slice(start, start + windowSize))
        if (start + windowSize >= patternText.length) break
      }
    }
  }
  const seen = new Set<string>()
  for (const window of windows) {
    for (const rule of PHRASE_RULES) {
      if (SCOPE_ORDER[rule.scope] > SCOPE_ORDER[scope]) continue
      const key = `${rule.label}|${rule.scope}`
      if (seen.has(key) || excluded.has(rule.label)) continue
      if (!rule.regex.test(window)) continue
      seen.add(key)
      push({ label: rule.label, category: rule.category, scope: rule.scope })
    }
  }
  return findings
}

/** E2 authorizer entry point: same scan, options-only signature; exempted labels are not returned. */
export function scanThreats(text: string, options: ScanThreatOptions = {}): ThreatFinding[] {
  return scanText(text, options)
}

/** Whether any returned finding blocks (findings without `severity` block). */
export function isBlockedFindings(findings: readonly ThreatFinding[]): boolean {
  return findings.some((finding) => finding.severity !== 'report')
}

export const THREAT_EXEMPTION_HINT = ' A deployment that needs a specific label can exempt it via threatExemptLabels.'
