// @tier pre-tag
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { spawnTsx } from '@deepseek-ai/dsh-evolution-test-support/tsx-launcher'
import { UnitKernel } from '../src/unit-kernel.ts'
import { unitJournalPort, unitSnapshotPort } from '../src/mutation-storage-adapter.ts'

async function waitFor(path: string, timeoutMs: number): Promise<string> {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    try { return await readFile(path, 'utf8') } catch { await new Promise(resolve => setTimeout(resolve, 20)) }
  }
  throw new Error('timeout waiting for ' + path)
}

it('recovers a UnitKernel after the process is killed between ops', async () => {
  const home = await tempRoot('dsh-mutation-crash-')
  const skills = join(home, 'skills')
  const source = join(skills, 'source', 'SKILL.md')
  const target = join(skills, 'target', 'SKILL.md')
  await mkdir(join(skills, 'source'), { recursive: true })
  await mkdir(join(skills, 'target'), { recursive: true })
  await writeFile(source, 'old-source', 'utf8')
  await writeFile(target, 'old-target', 'utf8')
  const unitUrl = new URL('../src/unit-kernel.ts', import.meta.url).href
  const ioUrl = new URL('../src/io.ts', import.meta.url).href
  const adapterUrl = new URL('../src/mutation-storage-adapter.ts', import.meta.url).href
  const scriptPath = join(home, 'crash.mts')
  const pidPath = join(home, 'child.pid')
  await writeFile(scriptPath, `
import { writeFile } from 'node:fs/promises'
import { UnitKernel } from ${JSON.stringify(unitUrl)}
import { nodeEvolutionIo } from ${JSON.stringify(ioUrl)}
import { unitJournalPort, unitSnapshotPort } from ${JSON.stringify(adapterUrl)}
const home = ${JSON.stringify(home)}
const base = nodeEvolutionIo()
const io = { ...base, async transact(path, task) {
  if (path.replaceAll('\\\\', '/').endsWith('target/SKILL.md')) { await writeFile(${JSON.stringify(pidPath)}, String(process.pid)); await new Promise(() => { setInterval(() => {}, 1000) }) }
  return base.transact(path, task)
} }
const unit = new UnitKernel({ nested: true, io, limits: { maxSkillFileBytes: 100000, maxSkillContentChars: 100000 }, snapshots: unitSnapshotPort(io, home), journal: unitJournalPort(io, home), now: () => 1 })
const result = await unit.apply({ name: 'source', roots: [{ name: 'source', protection: 'write' }], rootDirs: { source: ${JSON.stringify(skills)} }, ops: [
  { kind: 'write', target: ${JSON.stringify(source)}, content: 'new-source' },
  { kind: 'write', target: ${JSON.stringify(target)}, content: 'new-target' },
], origin: 'foreground', auditAction: 'extract', auditSummary: 'crash', eventAction: 'extract', unitId: 'crash-unit' })
if (!result.ok) process.exit(2)
`, 'utf8')
  const child = spawnTsx(scriptPath)
  const pid = Number(await waitFor(pidPath, 20_000))
  process.kill(pid, 'SIGKILL')
  await new Promise<void>(resolve => child.once('exit', () => { resolve() }))

  const io = nodeEvolutionIo()
  const recovery = new UnitKernel({ nested: true, io, limits: { maxSkillFileBytes: 100000, maxSkillContentChars: 100000 }, snapshots: unitSnapshotPort(io, home), journal: unitJournalPort(io, home) })
  const results = await recovery.recoverPrepared()
  expect(results.some(result => result.ok)).toBe(true)
  expect(await readFile(source, 'utf8')).toBe('old-source')
  expect(await readFile(target, 'utf8')).toBe('old-target')
}, 30_000)

it('resumes an undo killed after the reverting snapshot was written', async () => {
  const home = await tempRoot('dsh-undo-crash-')
  const skills = join(home, 'skills')
  const source = join(skills, 'source', 'SKILL.md')
  const target = join(skills, 'target', 'SKILL.md')
  await mkdir(join(skills, 'source'), { recursive: true })
  await mkdir(join(skills, 'target'), { recursive: true })
  await writeFile(source, 'new-source', 'utf8')
  await writeFile(target, 'new-target', 'utf8')
  const unitUrl = new URL('../src/unit-kernel.ts', import.meta.url).href
  const ioUrl = new URL('../src/io.ts', import.meta.url).href
  const adapterUrl = new URL('../src/mutation-storage-adapter.ts', import.meta.url).href
  const scriptPath = join(home, 'undo-crash.mts')
  const pidPath = join(home, 'child.pid')
  await writeFile(scriptPath, `
import { writeFile } from 'node:fs/promises'
import { UnitKernel } from ${JSON.stringify(unitUrl)}
import { nodeEvolutionIo } from ${JSON.stringify(ioUrl)}
import { unitJournalPort, unitSnapshotPort } from ${JSON.stringify(adapterUrl)}
const home = ${JSON.stringify(home)}
const source = ${JSON.stringify(source)}
const target = ${JSON.stringify(target)}
const base = nodeEvolutionIo()
const snapshots = unitSnapshotPort(base, home)
await snapshots.write({ unitId: 'undo-unit', state: 'committed', createdAt: 1, ops: [
  { target: source, before: 'old-source', after: 'new-source' },
  { target: target, before: 'old-target', after: 'new-target' },
] })
const io = { ...base, async transact(path, task) {
  if (path.replaceAll('\\\\', '/').endsWith('source/SKILL.md')) { await writeFile(${JSON.stringify(pidPath)}, String(process.pid)); await new Promise(() => { setInterval(() => {}, 1000) }) }
  return base.transact(path, task)
} }
const unit = new UnitKernel({ nested: true, io, limits: { maxSkillFileBytes: 100000, maxSkillContentChars: 100000 }, snapshots, journal: unitJournalPort(io, home) })
const result = await unit.undo('undo-unit')
if (!result.ok) process.exit(2)
`, 'utf8')
  const child = spawnTsx(scriptPath)
  const pid = Number(await waitFor(pidPath, 20_000))
  process.kill(pid, 'SIGKILL')
  await new Promise<void>(resolve => child.once('exit', () => { resolve() }))

  const io = nodeEvolutionIo()
  const snapshots = unitSnapshotPort(io, home)
  const recovery = new UnitKernel({ nested: true, io, limits: { maxSkillFileBytes: 100000, maxSkillContentChars: 100000 }, snapshots, journal: unitJournalPort(io, home) })
  const results = await recovery.recoverPrepared()
  expect(results.some(result => result.ok)).toBe(true)
  expect(await readFile(source, 'utf8')).toBe('old-source')
  expect(await readFile(target, 'utf8')).toBe('old-target')
  expect((await snapshots.read('undo-unit'))?.state).toBe('undone')
}, 30_000)
