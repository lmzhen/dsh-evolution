/** Evolution 2.0 / 1.0 migration CLI surface (standalone; never imported by runtime rows). */
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { EvolutionError } from '../shared/error.ts'
import { probeV1Migration, rollbackV1Switch, stageV1Migration, switchV1Migration, verifyV1Vault, type SwitchV1Result } from './v1-migration.ts'

export interface E2CliIO {
  readonly stdout: (text: string) => void
  readonly stderr: (text: string) => void
}

export interface E2CliResult {
  readonly code: number
  readonly value?: unknown
  readonly error?: { readonly code: string; readonly params: Record<string, unknown> }
}

interface ParsedArgs {
  readonly command: string | undefined
  readonly flags: ReadonlyMap<string, string | true>
}

function parse(argv: readonly string[]): ParsedArgs {
  const [command, ...rest] = argv
  const flags = new Map<string, string | true>()
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index]!
    if (!token.startsWith('--')) throw new EvolutionError('INVALID_INPUT', { field: 'argument', value: token })
    const equals = token.indexOf('=')
    if (equals > 0) { flags.set(token.slice(2, equals), token.slice(equals + 1)); continue }
    const next = rest[index + 1]
    if (next !== undefined && !next.startsWith('--')) { flags.set(token.slice(2), next); index += 1 }
    else flags.set(token.slice(2), true)
  }
  return { command, flags }
}

function stringFlag(flags: ReadonlyMap<string, string | true>, name: string): string {
  const value = flags.get(name)
  if (typeof value !== 'string' || value.length === 0) throw new EvolutionError('INVALID_INPUT', { field: name, reason: 'required' })
  return value
}

function optionalFlag(flags: ReadonlyMap<string, string | true>, name: string): string | undefined {
  const value = flags.get(name)
  if (value === true) throw new EvolutionError('INVALID_INPUT', { field: name, reason: 'value-required' })
  return value
}

/** Execute one migration CLI command; returns structured result and writes JSON output to io. */
export async function runE2Migrate(argv: readonly string[], io: E2CliIO): Promise<E2CliResult> {
  try {
    const { command, flags } = parse(argv)
    let value: unknown
    if (command === 'plan') {
      value = await probeV1Migration(stringFlag(flags, 'source'))
    } else if (command === 'stage') {
      value = await stageV1Migration({
        sourceHome: stringFlag(flags, 'source'),
        stagingRoot: stringFlag(flags, 'staging-root'),
        backupRoot: stringFlag(flags, 'backup-root'),
      })
    } else if (command === 'verify') {
      const memoryRoot = optionalFlag(flags, 'memory-root')
      value = await verifyV1Vault(stringFlag(flags, 'root'), memoryRoot)
    } else if (command === 'switch') {
      const memoryRoot = optionalFlag(flags, 'memory-root')
      const receiptPath = stringFlag(flags, 'receipt')
      const receipt = await switchV1Migration({
        sourceHome: stringFlag(flags, 'source'),
        stagingRoot: stringFlag(flags, 'staging-root'),
        backupRoot: stringFlag(flags, 'backup-root'),
        legacyRoot: stringFlag(flags, 'legacy-root'),
        ...(memoryRoot === undefined ? {} : { memoryRoot }),
      })
      await mkdir(dirname(receiptPath), { recursive: true })
      await writeFile(receiptPath, JSON.stringify(receipt, null, 2), 'utf8')
      value = receipt
    } else if (command === 'rollback') {
      const receiptPath = stringFlag(flags, 'receipt')
      let receipt: SwitchV1Result
      try { receipt = JSON.parse(await readFile(receiptPath, 'utf8')) as SwitchV1Result } catch (error) {
        throw new EvolutionError('INVALID_INPUT', { field: 'receipt', reason: 'unreadable', cause: error instanceof Error ? error.message : String(error) })
      }
      await rollbackV1Switch({ receipt })
      value = { rolledBack: true, sourceHome: receipt.sourceHome, stagingRoot: receipt.stagingRoot }
    } else {
      throw new EvolutionError('INVALID_INPUT', { field: 'command', value: command ?? null })
    }
    io.stdout(JSON.stringify({ ok: true, command, value }))
    return { code: 0, value }
  } catch (error) {
    const legacy = error instanceof EvolutionError ? error
      : typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
        ? error as { code: string; params?: Record<string, unknown> } : null
    const payload = legacy !== null
      ? { code: legacy.code, params: (legacy as { params?: Record<string, unknown> }).params ?? {} }
      : { code: 'INTERNAL_ERROR', params: { detail: error instanceof Error ? error.message : String(error) } }
    io.stderr(JSON.stringify({ ok: false, error: payload }))
    return { code: 1, error: payload }
  }
}

export async function main(argv: readonly string[] = process.argv.slice(2), io: E2CliIO = { stdout: (text) => console.log(text), stderr: (text) => console.error(text) }): Promise<number> {
  return (await runE2Migrate(argv, io)).code
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => { process.exitCode = code }).catch((error: unknown) => { console.error(error); process.exitCode = 1 })
}
