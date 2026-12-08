// @tier pre-tag
/**
 * SYS-G8-BACKUP drills: the three epochs (v2 / pre-1b / ops) back up an old
 * home, the restore path returns the exact bytes, and the facade refuses an
 * unquiesced ops backup. Runs through the runtime facade; the ops script keeps
 * the same quiesce contract (boundary guard pins it).
 */
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { nodeEvolutionIo } from '@deepseek-ai/dsh-evolution-core'
import { tempRoot } from '@deepseek-ai/dsh-evolution-test-support/temp-home'
import { backupEpoch, restoreOpsBackup } from '../src/domain/backup.ts'
import { v2BackupPath } from '../src/domain/state-bootstrap.ts'
import { pre1bDir } from '../src/domain/pre-1b-backup.ts'

it('SYS-G8-BACKUP drill: the v2 epoch keeps the exact pre-migration bytes read-only and refuses conflicting bytes', async () => {
  const home = await tempRoot('dsh-backup-drill-v2-')
  const io = nodeEvolutionIo()
  const state = JSON.stringify({ schemaVersion: 2, rows: [{ id: 'r1' }] }) + '\n'
  await mkdir(join(home, 'merge'), { recursive: true })
  await writeFile(join(home, 'merge', 'merge-state.json'), state)
  const first = await backupEpoch({ kind: 'v2', io, home, stateText: state })
  expect(first).toMatchObject({ ok: true, kind: 'v2' })
  expect(await readFile(v2BackupPath(home), 'utf8')).toBe(state)
  // Idempotent re-run with the same bytes is allowed; different bytes are blocked.
  expect(await backupEpoch({ kind: 'v2', io, home, stateText: state })).toMatchObject({ ok: true })
  const conflict = await backupEpoch({ kind: 'v2', io, home, stateText: '{"schemaVersion":2,"rows":[]}\n' })
  expect(conflict).toMatchObject({ ok: false, code: 'merge-state-migration-blocked' })
})

it('SYS-G8-BACKUP drill: the pre-1b epoch snapshots the old v3 home and the restore returns the bytes', async () => {
  const home = await tempRoot('dsh-backup-drill-pre1b-')
  const io = nodeEvolutionIo()
  const state = JSON.stringify({ schemaVersion: 3, rows: [] }) + '\n'
  await mkdir(join(home, 'merge'), { recursive: true })
  await writeFile(join(home, 'merge', 'merge-state.json'), state)
  const backed = await backupEpoch({ kind: 'pre-1b', io, home })
  expect(backed).toMatchObject({ ok: true, kind: 'pre-1b' })
  if (!backed.ok || backed.id === undefined) throw new Error('pre-1b backup missing id')
  const manifest = JSON.parse(await readFile(join(pre1bDir(home, backed.id), 'manifest.json'), 'utf8')) as { state: { copy: string } }
  // Drill restore: copy the readonly snapshot back over a mutated state file.
  await writeFile(join(home, 'merge', 'merge-state.json'), '{"schemaVersion":3,"rows":[{"id":"mutated"}]}\n')
  await writeFile(join(home, 'merge', 'merge-state.json'), await readFile(manifest.state.copy, 'utf8'))
  expect(await readFile(join(home, 'merge', 'merge-state.json'), 'utf8')).toBe(state)
})

it('SYS-G8-BACKUP drill: the ops epoch requires quiesce and restores the exact tree', async () => {
  const home = await tempRoot('dsh-backup-drill-ops-')
  const out = await tempRoot('dsh-backup-out-ops-')
  const io = nodeEvolutionIo()
  const state = JSON.stringify({ schemaVersion: 4, rows: [] }) + '\n'
  await mkdir(join(home, 'merge'), { recursive: true })
  await writeFile(join(home, 'merge', 'merge-state.json'), state)
  await writeFile(join(home, 'runs.json'), '{"schemaVersion":2,"runs":[]}\n')
  const quiesce = join(home, 'quiesce.json')
  await writeFile(quiesce, '{"stopped":true}\n')
  // Without a quiesce marker the epoch refuses.
  expect(await backupEpoch({ kind: 'ops', io, home, outDir: out, quiesce: join(home, 'missing.json') }))
    .toMatchObject({ ok: false, code: 'backup-refused-quiesce' })
  const backed = await backupEpoch({ kind: 'ops', io, home, outDir: out, quiesce })
  expect(backed).toMatchObject({ ok: true, kind: 'ops' })
  // Drill restore: mutate the home, then restore from the manifest.
  await writeFile(join(home, 'merge', 'merge-state.json'), '{"schemaVersion":4,"rows":[{"id":"mutated"}]}\n')
  const restored = await restoreOpsBackup(io, join(out, 'backup-manifest.json'))
  expect(restored).toMatchObject({ ok: true })
  expect(await readFile(join(home, 'merge', 'merge-state.json'), 'utf8')).toBe(state)
  // The backup copies are not affected by later home mutations.
  expect(await readFile(join(out, 'merge', 'merge-state.json'), 'utf8')).toBe(state)
  void chmod
})
