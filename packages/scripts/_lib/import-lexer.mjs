/**
 * Strict lexical import/export parser for G02 verify-structure (no third-party deps).
 *
 * Why lexical: the flat worktree has no `typescript`; the overlay/CI does. This tokenizer
 * strips comments, preserves string literals as tokens and recognises only real
 * `import` / `export ... from` / dynamic `import(...)` / `require(...)` statements, so a
 * string or comment that merely contains "import x from '../y'" is never an edge, and a
 * real edge cannot hide behind double quotes, multi-line clauses or arbitrary whitespace.
 *
 * Recognised (see `parseModuleReferences`):
 *   import x from 's' · import type { A } from 's' · import { type A, B as C } from 's'
 *   import * as ns from 's' · import 's' · import x = require('s')
 *   export { A, type B } from 's' · export type { A } from 's' · export * from 's' (barrel)
 *   export * as ns from 's' (barrel) · export type * from 's' (barrel)
 *   import('s') (dynamic; literal only) · require('s') (literal only)
 *
 * Type/value split: `typeOnly` is true only when every binding of the edge is type-only
 * (`import type ...`, `export type ... from`, or every inline specifier carries `type`).
 * A mixed clause yields `typeOnly:false` plus per-symbol `valueSymbols` / `typeSymbols`.
 *
 * Known lexical limits (documented, not silently ignored): template-literal text and
 * regex literals are skipped as opaque tokens, so a dynamic import inside `${...}` or a
 * template specifier is not parsed (non-literal dynamic imports are flagged instead);
 * `import('s')` used purely as a TS type query is treated as a value edge.
 */

const REGEX_PREV_PUNCT = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '~', '^', '<', '>'])
const REGEX_PREV_KEYWORDS = new Set(['return', 'case', 'typeof', 'void', 'delete', 'throw', 'new', 'in', 'of', 'instanceof', 'yield', 'await', 'else', 'do'])

function readQuoted(text, start, quote) {
  let j = start + 1
  let val = ''
  while (j < text.length) {
    const ch = text[j]
    if (ch === '\\') { val += text[j + 1] ?? ''; j += 2; continue }
    if (ch === '\n') break
    if (ch === quote) return { value: val, end: j + 1 }
    val += ch
    j += 1
  }
  return { value: val, end: j }
}

function readTemplate(text, start) {
  let j = start + 1
  while (j < text.length) {
    const ch = text[j]
    if (ch === '\\') { j += 2; continue }
    if (ch === '`') return j + 1
    if (ch === '$' && text[j + 1] === '{') {
      let depth = 1
      j += 2
      while (j < text.length && depth > 0) {
        const d = text[j]
        if (d === "'" || d === '"') { j = readQuoted(text, j, d).end; continue }
        if (d === '`') { j = readTemplate(text, j); continue }
        if (d === '{') depth += 1
        else if (d === '}') depth -= 1
        j += 1
      }
      continue
    }
    j += 1
  }
  return j
}

function readRegex(text, start) {
  let j = start + 1
  let inClass = false
  while (j < text.length) {
    const ch = text[j]
    if (ch === '\n') return -1
    if (ch === '\\') { j += 2; continue }
    if (ch === '[') inClass = true
    else if (ch === ']') inClass = false
    else if (ch === '/' && !inClass) {
      j += 1
      while (j < text.length && /[a-z]/i.test(text[j])) j += 1
      return j
    }
    j += 1
  }
  return -1
}

/** Tokenize TS/JS source into ident/string/number/punct/template/regex tokens with 1-based lines. */
export function tokenize(text) {
  const tokens = []
  const n = text.length
  let i = 0
  let line = 1
  while (i < n) {
    const c = text[i]
    if (c === '\n') { line += 1; i += 1; continue }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\uFEFF') { i += 1; continue }
    if (c === '/' && text[i + 1] === '/') { i += 2; while (i < n && text[i] !== '\n') i += 1; continue }
    if (c === '/' && text[i + 1] === '*') {
      i += 2
      while (i < n && !(text[i] === '*' && text[i + 1] === '/')) { if (text[i] === '\n') line += 1; i += 1 }
      i += 2
      continue
    }
    if (c === "'" || c === '"') {
      const startLine = line
      const r = readQuoted(text, i, c)
      tokens.push({ type: 'string', value: r.value, line: startLine })
      i = r.end
      continue
    }
    if (c === '`') {
      const startLine = line
      const end = readTemplate(text, i)
      const raw = text.slice(i, end)
      for (const ch of raw) if (ch === '\n') line += 1
      // a no-substitution template can be a specifier; keep its raw content, else opaque
      tokens.push({ type: 'template', value: raw.startsWith('`') && raw.endsWith('`') ? raw.slice(1, -1) : '', line: startLine })
      i = end
      continue
    }
    if (c === '/') {
      const p = tokens[tokens.length - 1]
      const allowed = !p || (p.type === 'punct' && REGEX_PREV_PUNCT.has(p.value)) || (p.type === 'ident' && REGEX_PREV_KEYWORDS.has(p.value))
      if (allowed) {
        const end = readRegex(text, i)
        if (end > 0) { tokens.push({ type: 'regex', value: '', line }); i = end; continue }
      }
    }
    if (/[A-Za-z_$]/.test(c)) {
      const startLine = line
      let j = i + 1
      while (j < n && /[\w$]/.test(text[j])) j += 1
      tokens.push({ type: 'ident', value: text.slice(i, j), line: startLine })
      i = j
      continue
    }
    if (/[0-9]/.test(c)) {
      const startLine = line
      let j = i + 1
      while (j < n && /[\w.]/.test(text[j])) j += 1
      tokens.push({ type: 'number', value: text.slice(i, j), line: startLine })
      i = j
      continue
    }
    tokens.push({ type: 'punct', value: c, line })
    i += 1
  }
  return tokens
}

function parseNamedSpecifiers(tokens, from) {
  // `from` indexes the token right after `{`; returns { specs, end } where end is after `}`.
  const specs = []
  let j = from
  while (j < tokens.length && !(tokens[j].type === 'punct' && tokens[j].value === '}')) {
    const tok = tokens[j]
    if (tok.type === 'punct' && tok.value === ',') { j += 1; continue }
    let typeOnly = false
    if (tok.type === 'ident' && tok.value === 'type' && tokens[j + 1]?.type === 'ident' && tokens[j + 1].value !== 'as') {
      typeOnly = true
      j += 1
    }
    if (tokens[j]?.type !== 'ident') { j += 1; continue }
    const name = tokens[j].value
    j += 1
    if (tokens[j]?.type === 'ident' && tokens[j].value === 'as') j += 2
    specs.push({ name, typeOnly })
  }
  return { specs, end: j + 1 }
}

/**
 * Parse all module references of one source file.
 * Returns `{ edges, barrels, issues }`:
 *   edge = { file, line, specifier, kind, typeOnly, valueSymbols, typeSymbols, symbols }
 *   barrel = { file, line, specifier }
 *   issue = { code, file, line, message }  (non-literal dynamic import/require)
 */
export function parseModuleReferences(text, file) {
  const tokens = tokenize(text)
  const edges = []
  const barrels = []
  const issues = []
  const at = (k) => tokens[k]
  let i = 0
  while (i < tokens.length) {
    const t = tokens[i]
    const prev = tokens[i - 1]
    if (t.type === 'ident' && t.value === 'import' && !(prev && prev.type === 'punct' && prev.value === '.')) {
      const next = at(i + 1)
      if (!next) break
      if (next.type === 'punct' && next.value === '.') { i += 1; continue } // import.meta
      if (next.type === 'punct' && next.value === '(') {
        const arg = at(i + 2)
        if (arg && arg.type === 'string') edges.push({ file, line: t.line, specifier: arg.value, kind: 'dynamic', typeOnly: false, valueSymbols: ['*'], typeSymbols: [], symbols: ['*'] })
        else issues.push({ code: 'DYNAMIC_IMPORT_NONLITERAL', file, line: t.line, message: `dynamic import() with a non-literal specifier at ${file}:${t.line}` })
        i += 1
        continue
      }
      if (next.type === 'string') {
        edges.push({ file, line: t.line, specifier: next.value, kind: 'import', typeOnly: false, valueSymbols: ['*'], typeSymbols: [], symbols: ['*'] })
        i += 2
        continue
      }
      if (next.type === 'ident' && at(i + 2)?.type === 'punct' && at(i + 2).value === '=' && at(i + 3)?.type === 'ident' && at(i + 3).value === 'require' && at(i + 4)?.type === 'punct' && at(i + 4).value === '(') {
        const arg = at(i + 5)
        if (arg && arg.type === 'string') edges.push({ file, line: t.line, specifier: arg.value, kind: 'import-equals', typeOnly: false, valueSymbols: ['*'], typeSymbols: [], symbols: ['*'] })
        else issues.push({ code: 'REQUIRE_NONLITERAL', file, line: t.line, message: `import = require() with a non-literal specifier at ${file}:${t.line}` })
        i += 6
        continue
      }
      let j = i + 1
      let typeOnlyMod = false
      if (at(j)?.type === 'ident' && at(j).value === 'type' && at(j + 1) && !(at(j + 1).type === 'ident' && at(j + 1).value === 'from') && !(at(j + 1).type === 'punct' && at(j + 1).value === ',')) {
        typeOnlyMod = true
        j += 1
      }
      const valueSymbols = []
      const typeSymbols = []
      while (j < tokens.length) {
        const tok = at(j)
        if (tok.type === 'ident' && tok.value === 'from') break
        if (tok.type === 'punct' && tok.value === '{') {
          const { specs, end } = parseNamedSpecifiers(tokens, j + 1)
          for (const s of specs) {
            if (typeOnlyMod || s.typeOnly) typeSymbols.push(s.name)
            else valueSymbols.push(s.name)
          }
          j = end
          continue
        }
        if (tok.type === 'punct' && tok.value === '*') {
          if (at(j + 1)?.type === 'ident' && at(j + 1).value === 'as') {
            if (typeOnlyMod) typeSymbols.push('*')
            else valueSymbols.push('*')
            j += 3
          } else j += 1
          continue
        }
        if (tok.type === 'punct' && tok.value === ',') { j += 1; continue }
        if (tok.type === 'ident') {
          if (typeOnlyMod) typeSymbols.push('default')
          else valueSymbols.push('default')
          j += 1
          continue
        }
        j += 1
      }
      const fromTok = at(j)
      const specTok = at(j + 1)
      if (fromTok?.type === 'ident' && fromTok.value === 'from' && specTok?.type === 'string') {
        const isTypeOnly = typeOnlyMod || (valueSymbols.length === 0 && typeSymbols.length > 0)
        edges.push({
          file, line: t.line, specifier: specTok.value, kind: 'import', typeOnly: isTypeOnly,
          valueSymbols: isTypeOnly ? [] : valueSymbols, typeSymbols, symbols: [...valueSymbols, ...typeSymbols],
        })
        i = j + 2
        continue
      }
      i += 1
      continue
    }
    if (t.type === 'ident' && t.value === 'require' && at(i + 1)?.type === 'punct' && at(i + 1).value === '(' && !(prev && prev.type === 'punct' && prev.value === '.')) {
      const arg = at(i + 2)
      if (arg && arg.type === 'string') edges.push({ file, line: t.line, specifier: arg.value, kind: 'require', typeOnly: false, valueSymbols: ['*'], typeSymbols: [], symbols: ['*'] })
      else issues.push({ code: 'REQUIRE_NONLITERAL', file, line: t.line, message: `require() with a non-literal specifier at ${file}:${t.line}` })
      i += 1
      continue
    }
    if (t.type === 'ident' && t.value === 'export' && !(prev && prev.type === 'punct' && prev.value === '.')) {
      let j = i + 1
      let typeOnlyMod = false
      if (at(j)?.type === 'ident' && at(j).value === 'type' && at(j + 1)?.type === 'punct' && (at(j + 1).value === '*' || at(j + 1).value === '{')) {
        typeOnlyMod = true
        j += 1
      }
      if (at(j)?.type === 'punct' && at(j).value === '*') {
        let k = j + 1
        if (at(k)?.type === 'ident' && at(k).value === 'as') k += 2
        if (at(k)?.type === 'ident' && at(k).value === 'from' && at(k + 1)?.type === 'string') {
          barrels.push({ file, line: t.line, specifier: at(k + 1).value })
          edges.push({ file, line: t.line, specifier: at(k + 1).value, kind: 'export', typeOnly: typeOnlyMod, valueSymbols: typeOnlyMod ? [] : ['*'], typeSymbols: typeOnlyMod ? ['*'] : [], symbols: ['*'] })
          i = k + 2
          continue
        }
        i += 1
        continue
      }
      if (at(j)?.type === 'punct' && at(j).value === '{') {
        const { specs, end } = parseNamedSpecifiers(tokens, j + 1)
        const after = end
        if (at(after)?.type === 'ident' && at(after).value === 'from' && at(after + 1)?.type === 'string') {
          const valueSymbols = []
          const typeSymbols = []
          for (const s of specs) {
            if (typeOnlyMod || s.typeOnly) typeSymbols.push(s.name)
            else valueSymbols.push(s.name)
          }
          const isTypeOnly = typeOnlyMod || (valueSymbols.length === 0 && typeSymbols.length > 0)
          edges.push({
            file, line: t.line, specifier: at(after + 1).value, kind: 'export', typeOnly: isTypeOnly,
            valueSymbols: isTypeOnly ? [] : valueSymbols, typeSymbols, symbols: [...valueSymbols, ...typeSymbols],
          })
          i = after + 2
          continue
        }
        i = end
        continue
      }
      i += 1
      continue
    }
    i += 1
  }
  return { edges, barrels, issues }
}
