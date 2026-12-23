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
  const before = prev.get(path) ?? null
  const plan = validatePlanShape({
    kind: 'test', actor: { type: 'system' }, title: title, rationale: 'seed reading acceptance home', baseRevision: home.revision(), inputs: [],
    ops: [{ op: 'write', path, pathKind: 'skill', content: { hash: sha256Hex(text), kind: 'skill', text }, expectedBefore: before }],
    events: [], preview: { files: [] }, policy: { requiresApproval: false },
  })
  await home.apply(plan)
  prev.set(path, sha256Hex(text))
}

const richBody = [
  '# 发布前核对', '', '这是 **第一段**，带 `行内代码` 和 [相对链接](references/checklist.md) 以及 [外部链接](https://example.com)。', '',
  '## 步骤', '', '1. 打开清单', '2. 逐项核对', '3. 记录结果', '',
  '> 注意：这是只读预览。', '',
  '| 检查项 | 状态 |', '| --- | --- |', '| 版本号 | 待核对 |', '| 证据 | 待补齐 |', '',
  '```ts', "export const release = { version: '0.76.0', ok: true }", 'export function check(items: string[]): boolean { return items.length > 0 }', '```', '',
  '<details>', '<summary>补充说明</summary>', '这里是字面 HTML 内容，不应被执行。', '</details>', '',
  '脚注示例[^1]。', '', '[^1]: 这是脚注内容。',
].join('\n')
const bodyV2 = richBody + '\n\n## 追加段落\n\n这是第二版新增的一段正文，用来验证纯新增差异。\n'
const fmOnly = '---\nname: reading-demo\ndescription: "只有技能信息"\n---\n'
const malformed = '---\nname: reading-demo\ndescription: "未闭合"\n\n# 没有闭合围栏的正文\n\n这段会被保守拦截。\n'
const longPrefix = Array.from({ length: 420 }, (_, i) => `第 ${i + 1} 段：` + '长文本内容用来验证截断边界。'.repeat(4)).join('\n\n')
const longBodyA = '# 长篇技能\n\n' + longPrefix + '\n\n结尾标记：A\n'
const longBodyB = '# 长篇技能\n\n' + longPrefix + '\n\n结尾标记：B\n'
const bodyFinal = richBody.replace('第一段', '当前版本（v10）').replace('这里只读预览', '这里只读预览')
const edgeYaml = '---\nname: reading-edge\ndescription: "只有技能信息，没有正文"\n---\n'

await writeRaw('reading-demo', fm('reading-demo', '首版：完整 Markdown 阅读演示', richBody), 'v1 first rich body')
await writeRaw('reading-demo', fm('reading-demo', '第二版：追加章节（纯新增）', bodyV2), 'v2 pure insertion')
await writeRaw('reading-demo', fm('reading-demo', '第三版：只改开头技能信息', bodyV2), 'v3 metadata only')
await writeRaw('reading-demo', fmOnly, 'v4 frontmatter only')
await writeRaw('reading-demo', malformed, 'v5 malformed unclosed')
await writeRaw('reading-demo', fm('reading-demo', '第六版：超长正文 A', longBodyA), 'v6 long A')
await writeRaw('reading-demo', fm('reading-demo', '第七版：超长正文 B（仅后半不同）', longBodyB), 'v7 long B')
await writeRaw('reading-demo', '   \n\n', 'v8 whitespace only')
await writeRaw('reading-demo', fm('reading-demo', '当前版本：最终 Markdown 演示', bodyFinal), 'v9 final rich body')
await writeRaw('reading-long', fm('reading-long', '当前正文超过预览上限', longBodyA), 'long current v1')
await writeRaw('reading-edge', edgeYaml, 'frontmatter only current v1')

console.log('seeded', [...prev.keys()].length, 'files; home revision', home.revision())
await home.close()
