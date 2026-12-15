// @tier pre-tag
/** G3a-2/3/4 端到端：undoUnit 必须整单元回滚（零写预检 + 四分量），并守住两条硬判据。 */
import { expect, it } from 'vitest'
import { activationReadyContext } from '@deepseek-ai/dsh-evolution-test-support/activation'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import EvolutionIoRegistry from '@deepseek-ai/dsh-evolution-core/io-registry'
import * as NodeIo from '@deepseek-ai/dsh-evolution-core/io-node'
import EvolutionCurator from '../src/index.ts'
import { planExtract } from '@deepseek-ai/dsh-evolution-core/extract'
import { newestUnitId } from '../src/unit-undo-plan.ts'

const stamp = String.fromCharCode(10)
const bodyWithExtra = ['---', 'name: u-skill', 'description: u-skill body', '---', '', '## Extra', 'extra content', ''].join(stamp)

const setup = async () => {
  const home = await mkdtemp(join(tmpdir(), 'dsh-undo-unit-'))
  process.env.DSH_HOME = home
  const ctx = activationReadyContext()
  await ctx.plugin(EvolutionIoRegistry)
  await ctx.plugin(NodeIo)
  const curator = new EvolutionCurator(ctx, { autoStart: false })
  const lib = curator.skills
  await lib.create('u-skill', bodyWithExtra, 'foreground')
  return { home, curator, lib, file: join(home, 'evolution', 'skills', 'u-skill', 'references', 'x.md') }
}

it('R-G3a-2：一次 undoUnit 把整单元回滚 —— 本单元创建的文件消失、正文回到搬移前', async () => {
  const { home, curator, lib } = await setup()
  try {
    const before = await lib.read('u-skill')
    const moved = await lib.restructure('u-skill', [{ heading: 'Extra', toFile: 'references/extra.md' }], 'foreground')
    expect(moved.ok, moved.message).toBe(true)
    const unit = newestUnitId(await lib.listVersions('u-skill'))
    expect(unit).toBeDefined()
    const undone = await curator.undoUnit('u-skill', unit)
    expect(undone.ok, undone.message).toBe(true)
    expect(await lib.read('u-skill')).toBe(before)
    expect(existsSync(join(home, 'evolution', 'skills', 'u-skill', 'references', 'extra.md'))).toBe(false)
  } finally { await rm(home, { recursive: true, force: true }) }
})

it('R2-04: a single-skill undo is one unit and can itself be undone', async () => {
  const { home, curator, lib } = await setup()
  try {
    const before = await lib.read('u-skill')
    const restructured = await lib.restructure('u-skill', [{ heading: 'Extra', toFile: 'references/extra.md' }], 'foreground')
    expect(restructured.ok, restructured.message).toBe(true)
    const unit = newestUnitId(await lib.listVersions('u-skill'))
    expect(unit).toBeDefined()
    const undone = await curator.undoUnit('u-skill', unit)
    expect(undone.ok, undone.message).toBe(true)
    expect(await lib.read('u-skill')).toBe(before)
    expect(existsSync(join(home, 'evolution', 'skills', 'u-skill', 'references', 'extra.md'))).toBe(false)
    const undoUnit = newestUnitId(await lib.listVersions('u-skill'))
    expect(undoUnit).toBeDefined()
    expect(undoUnit).not.toBe(unit)
    const redone = await curator.undoUnit('u-skill', undoUnit)
    expect(redone.ok, redone.message).toBe(true)
    expect(await lib.read('u-skill')).not.toContain('## Extra')
    expect(existsSync(join(home, 'evolution', 'skills', 'u-skill', 'references', 'extra.md'))).toBe(true)
  } finally { await rm(home, { recursive: true, force: true }) }
})

it('R-G3a-4：追加型搬移必须写回旧字节、不得删文件', async () => {
  const { home, curator, lib, file } = await setup()
  try {
    await lib.writeSupportFile('u-skill', 'references/x.md', 'pre-unit bytes' + stamp, 'foreground')
    const moved = await lib.restructure('u-skill', [{ heading: 'Extra', toFile: 'references/x.md' }], 'foreground')
    expect(moved.ok, moved.message).toBe(true)
    expect(existsSync(file)).toBe(true)
    expect(readFileSync(file, 'utf8')).toContain('extra content')
    const unit = newestUnitId(await lib.listVersions('u-skill'))
    const undone = await curator.undoUnit('u-skill', unit)
    expect(undone.ok, undone.message).toBe(true)
    expect(existsSync(file)).toBe(true)
    expect(readFileSync(file, 'utf8')).toBe('pre-unit bytes' + stamp)
  } finally { await rm(home, { recursive: true, force: true }) }
})


const USABLE = (name: string, extra = '') => ['---', 'name: ' + name, 'description: ' + name + ' fixture', '---', '', '# ' + name, '', 'Body of ' + name + '.', extra, ''].join(stamp)

it('R-G3a-5：merge 已有目标的 unit 整体撤销，源从归档恢复', async () => {
  const { home, curator, lib } = await setup()
  try {
    await lib.create('target-skill', USABLE('target-skill'), 'foreground')
    await lib.create('src-a', USABLE('src-a'), 'foreground')
    writeFileSync(join(home, 'evolution', 'skills', 'target-skill', '.hermes-managed'), '')
    writeFileSync(join(home, 'evolution', 'skills', 'src-a', '.hermes-managed'), '')
    const targetBody = (await lib.read('target-skill')) ?? ''
    const sourceBody = (await lib.read('src-a')) ?? ''
    const commit = await lib.commitMerge({
      target: 'target-skill',
      targetExists: true,
      sources: ['src-a'],
      body: USABLE('target-skill', '## Merged'),
      supportFiles: [],
      expectedTargetBody: targetBody,
      expectedSourceBodies: [{ name: 'src-a', body: sourceBody }],
      origin: 'foreground',
      summary: 'e2e merge',
    })
    expect(commit.ok, commit.message).toBe(true)
    expect(commit.unitId).toBeDefined()
    const undone = await curator.undoUnit('target-skill', commit.unitId)
    expect(undone.ok, undone.message).toBe(true)
    expect(await lib.read('target-skill')).toBe(targetBody)
    expect(await lib.read('src-a')).toBe(sourceBody)
  } finally { await rm(home, { recursive: true, force: true }) }
})

it('R-G3a-6：merge 新建目标的 unit 撤销时归档目标并恢复源', async () => {
  const { home, curator, lib } = await setup()
  try {
    await lib.create('src-a', USABLE('src-a'), 'foreground')
    const sourceBody = (await lib.read('src-a')) ?? ''
    const commit = await lib.commitMerge({
      target: 'umbrella',
      targetExists: false,
      sources: ['src-a'],
      body: USABLE('umbrella'),
      supportFiles: [],
      expectedTargetBody: null,
      expectedSourceBodies: [{ name: 'src-a', body: sourceBody }],
      origin: 'foreground',
      summary: 'e2e create merge',
    })
    expect(commit.ok, commit.message).toBe(true)
    const undone = await curator.undoUnit('umbrella', commit.unitId)
    expect(undone.ok, undone.message).toBe(true)
    expect(await lib.read('umbrella')).toBeNull()
    expect(await lib.read('src-a')).toBe(sourceBody)
  } finally { await rm(home, { recursive: true, force: true }) }
})

it('R-G3a-3：支撑文件被手改过 ⇒ 零写拒绝，文件原样保留', async () => {
  const { home, curator, lib } = await setup()
  try {
    const target = join(home, 'evolution', 'skills', 'u-skill', 'references', 'extra.md')
    const moved = await lib.restructure('u-skill', [{ heading: 'Extra', toFile: 'references/extra.md' }], 'foreground')
    expect(moved.ok, moved.message).toBe(true)
    expect(existsSync(target)).toBe(true)
    const handEdited = 'hand edited' + stamp
    writeFileSync(target, handEdited)
    const unit = newestUnitId(await lib.listVersions('u-skill'))
    const undone = await curator.undoUnit('u-skill', unit)
    expect(undone.ok).toBe(false)
    // R86 同源：拒绝必须点名被判对象 —— 只断 ok===false 无法归因（可能拒错了东西）。
    expect(undone.message).toContain('references/extra.md')
    expect(existsSync(target)).toBe(true)
    expect(readFileSync(target, 'utf8')).toBe(handEdited)
  } finally { await rm(home, { recursive: true, force: true }) }
})

it('R2-03: a MISSING support file refuses the whole unit before any write', async () => {
  const { home, curator, lib } = await setup()
  try {
    const target = join(home, 'evolution', 'skills', 'u-skill', 'references', 'extra.md')
    const moved = await lib.restructure('u-skill', [{ heading: 'Extra', toFile: 'references/extra.md' }], 'foreground')
    expect(moved.ok, moved.message).toBe(true)
    const liveBody = await lib.read('u-skill')
    rmSync(target)
    const unit = newestUnitId(await lib.listVersions('u-skill'))
    const undone = await curator.undoUnit('u-skill', unit)
    expect(undone.ok).toBe(false)
    expect(undone.message).toContain('references/extra.md')
    expect(await lib.read('u-skill')).toBe(liveBody)
  } finally { await rm(home, { recursive: true, force: true }) }
})

it('R2-03: an UNREADABLE support path refuses the whole unit before any write', async () => {
  const { home, curator, lib } = await setup()
  try {
    const target = join(home, 'evolution', 'skills', 'u-skill', 'references', 'extra.md')
    const moved = await lib.restructure('u-skill', [{ heading: 'Extra', toFile: 'references/extra.md' }], 'foreground')
    expect(moved.ok, moved.message).toBe(true)
    const liveBody = await lib.read('u-skill')
    rmSync(target)
    mkdirSync(target)
    const unit = newestUnitId(await lib.listVersions('u-skill'))
    const undone = await curator.undoUnit('u-skill', unit)
    expect(undone.ok).toBe(false)
    expect(undone.message).toContain('references/extra.md')
    expect(await lib.read('u-skill')).toBe(liveBody)
  } finally { await rm(home, { recursive: true, force: true }) }
})

it('R-G3a-2b：extract 的 source/target/support 由一次 undoUnit 全字节还原', async () => {
  const { home, curator, lib } = await setup()
  try {
    const sourceBody = ['---', 'name: ex-source', 'description: extract source', '---', '', '# Source', '', 'Intro.', '', '## Details', '', 'reusable detail. See references/shared.md for details', '', '## Usage', '', 'Use it.', ''].join(stamp)
    const targetBody = ['---', 'name: ex-target', 'description: extract target', '---', '', '# Target', '', 'Existing.', ''].join(stamp)
    await lib.create('ex-source', sourceBody, 'foreground')
    await lib.create('ex-target', targetBody, 'foreground')
    writeFileSync(join(home, 'evolution', 'skills', 'ex-target', '.hermes-managed'), '')
    await lib.writeSupportFile('ex-source', 'references/shared.md', 'shared bytes' + stamp, 'foreground')
    const plan = planExtract({
      body: sourceBody.replace(/^---[\s\S]*?---\n\n/, ''),
      sourceName: 'ex-source', targetName: 'ex-target', targetExists: true, outcome: 'extract',
      owner: { mode: 'covered', name: 'ex-target', triggerCovers: true, outcomeCovers: true, reason: 'e2e' },
      requests: [{ heading: 'Details' }], sourceFiles: ['references/shared.md'], targetFiles: [],
    })
    expect(plan.ok, plan.ok ? '' : plan.message).toBe(true)
    if (!plan.ok) return
    const moved = await lib.extract(plan.plan, 'foreground')
    expect(moved.ok, moved.message).toBe(true)
    expect(readFileSync(join(home, 'evolution', 'skills', 'ex-target', 'references', 'shared.md'), 'utf8')).toBe('shared bytes' + stamp)
    const unit = newestUnitId(await lib.listVersions('ex-target'))
    expect(unit).toBeDefined()
    const undone = await curator.undoUnit('ex-target', unit)
    expect(undone.ok, undone.message).toBe(true)
    expect(await lib.read('ex-source')).toBe(sourceBody)
    expect(await lib.read('ex-target')).toBe(targetBody)
    expect(readFileSync(join(home, 'evolution', 'skills', 'ex-source', 'references', 'shared.md'), 'utf8')).toBe('shared bytes' + stamp)
    expect(existsSync(join(home, 'evolution', 'skills', 'ex-target', 'references', 'shared.md'))).toBe(false)
  } finally { await rm(home, { recursive: true, force: true }) }
})

