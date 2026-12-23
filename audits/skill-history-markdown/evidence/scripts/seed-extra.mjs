import { mkdirSync } from 'node:fs'
import { openVault } from 'file:///D:/dsh/_lab/evolution-1.0/r96-rc4-build/upstream-rc4/packages/evolution/evolution/src/vault/vault.ts'
import { VaultMemoryHome } from 'file:///D:/dsh/_lab/evolution-1.0/r96-rc4-build/upstream-rc4/packages/evolution/evolution/src/change/vault-home.ts'
import { createNodeVaultIo } from 'file:///D:/dsh/_lab/evolution-1.0/r96-rc4-build/upstream-rc4/packages/evolution/evolution/src/platform/node-io.ts'
import { resolveHomePaths } from 'file:///D:/dsh/_lab/evolution-1.0/r96-rc4-build/upstream-rc4/packages/evolution/evolution/src/shared/paths.ts'
import { createConfigPort } from 'file:///D:/dsh/_lab/evolution-1.0/r96-rc4-build/upstream-rc4/packages/evolution/evolution/src/domain/policy/ports.ts'
import { validatePlanShape } from 'file:///D:/dsh/_lab/evolution-1.0/r96-rc4-build/upstream-rc4/packages/evolution/evolution/src/kernel/plan.ts'
import { sha256Hex } from 'file:///D:/dsh/_lab/evolution-1.0/r96-rc4-build/upstream-rc4/packages/evolution/evolution/src/shared/content.ts'

const HOME = 'D:\\dsh\\_lab\\reading-accept-20261223\\home'
const held = 'D:\\dsh\\_lab\\reading-accept-20261223\\held'
mkdirSync(held, { recursive: true })
const paths = resolveHomePaths({ dshHome: HOME })
const vault = await openVault({ root: paths.homeDir, heldRoot: held, memoryRoot: paths.memoryRoot, skillsRoot: paths.skillsRoot, io: createNodeVaultIo(), reconcileOnCommit: false })
const home = new VaultMemoryHome(vault, { config: createConfigPort({}), now: () => Date.now(), paths })
home.registerPlanHandler({ kind: 'test', validate() {} })
const fm = (name, desc, body) => `---\nname: ${name}\ndescription: ${JSON.stringify(desc)}\n---\n\n${body}\n`
const prev = new Map()
async function writeRaw(name, text, title) {
  const path = `skills/${name}/SKILL.md`
  const plan = validatePlanShape({
    kind: 'test', actor: { type: 'system' }, title, rationale: 'seed reading edge acceptance', baseRevision: home.revision(), inputs: [],
    ops: [{ op: 'write', path, pathKind: 'skill', content: { hash: sha256Hex(text), kind: 'skill', text }, expectedBefore: prev.get(path) ?? null }],
    events: [], preview: { files: [] }, policy: { requiresApproval: false },
  })
  await home.apply(plan)
  prev.set(path, sha256Hex(text))
}
const insertBody = '# 纯新增演示\n\n这是第一版原有的第一段正文。\n\n这是第一版原有的第二段正文。\n'
await writeRaw('reading-insert', fm('reading-insert', '纯新增对照', insertBody), 'insert v1')
await writeRaw('reading-insert', fm('reading-insert', '纯新增对照', insertBody + '\n## 追加的一节\n\n这一节只在第二版出现，用来验证纯新增不产生空删除行。\n'), 'insert v2 pure insertion')
const longPrefix = Array.from({ length: 420 }, (_, i) => `第 ${i + 1} 段：` + '截断边界对照文本。'.repeat(5)).join('\n\n')
const longA = '# 截断边界对照\n\n' + longPrefix + '\n\n尾部标记：A\n'
const longB = '# 截断边界对照\n\n' + longPrefix + '\n\n尾部标记：B\n'
await writeRaw('reading-partial', fm('reading-partial', '截断边界对照', longA), 'partial v1 long A')
await writeRaw('reading-partial', fm('reading-partial', '截断边界对照', longB), 'partial v2 long B')
console.log('extra seeded; revision', home.revision())
await home.close()
