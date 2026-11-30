# B0 基线报告：测试、profile、state、能力矩阵

- 日期：2026-11-30
- 状态：**基线初测完成；能力矩阵待 B0 人工评审后冻结**
- 方案：`21-robust-incremental-optimization-blueprint.md`
- 基线：mirror `0.61.3` + 平台 `0.2.2-rc.5`

## 1. 能力矩阵

产物：

- `family-capability-matrix.json`（机器生成）
- `family-capability-matrix.md`（人读，待评审）

自动统计：

- 20 包；
- source 84,507 行（`.ts/.tsx`，含生成/类型文件）；
- 548 个 spec 文件；
- 最大包 `evolution-core`：33,385 行 / 177 spec；
- `evolution-merge` + `merge-engine`：10,007 行；
- `evolution-skill-discovery`：3,770 行 / 31 spec，含 catalog/domain cards/`skill_search`/usage，不能按“最小 domain”删；
- bundle forms 来自 `packages/scripts/bundle-rows.json`，已写入矩阵。

规则：矩阵未评审/未覆盖的能力不得删除或替换。

## 2. 测试基线

运行环境：overlay `D:\dsh\harness-rc5\packages\evolution`，vitest 来自 overlay `node_modules`。

### fast lane

命令：

```bash
cd D:\dsh\harness-rc5\packages\evolution
FAMILY_TIER=fast node ../../node_modules/vitest/vitest.mjs run -c scripts/vitest.family.config.mjs
```

结果：

- 修复 overlay 环境 fixture 前：166 files / 804 tests，802 pass、2 fail；
  - `evolution-core/tests/platform-line.spec.ts`：`gen-platform-line.mjs --check` 需要仓库根 `platform-line.json`，overlay 根没有；
  - `evolution-merge-ui/tests/settings.client.spec.ts`：测试从 `process.cwd()/packages/evolution/INSTALL.md` 或 `process.cwd()/packages/INSTALL.md` 找文件；B0 命令 `cd packages/evolution` 后自然找不到，是 **CWD/路径契约**，不是 overlay layout。
- 补上 overlay 临时 fixture（overlay 根 `platform-line.json`、`packages/evolution/packages/INSTALL.md`、`.../packages/evolution/INSTALL.md`）后：**166 files / 804 tests 全通过**。
- 这些 fixture 是 **repo 外/未跟踪** 的；绿色结果依赖它们，不能写成“repo 原生全绿”。

结论：fast 失败里 platform-line 是 overlay 根缺文件，INSTALL 是 CWD 契约；两者都不是产品逻辑失败，但测试路径契约本身是缺陷，应进 B0/B9 修复清单。

原生 mirror 布局尝试：用 overlay vitest 指向 mirror 的 `packages/scripts/vitest.family.config.mjs` 失败于 `ERR_MODULE_NOT_FOUND`（mirror `node_modules` 不完整），因此 mirror 原生 lane 仍未取得基线；必须在 CI 或完整 pnpm install 环境重跑。

### full lane

命令：

```bash
FAMILY_TIER=full node ../../node_modules/vitest/vitest.mjs run -c scripts/vitest.family.config.mjs
```

结果：

- 477 files / 2,575 tests：2,574 pass、1 fail；
- 失败：`evolution-core/tests/unit-members.spec.ts` 源码级判据硬编码 `packages/evolution/evolution-core/src/unit-members.ts`。overlay 的 CWD 是 `packages/evolution`，拼成嵌套路径；mirror 原生路径是 `packages/evolution-core/...`，所以该测试在两种布局下都无法同时正确——这是 **test path-contract 缺陷**，不是产品逻辑失败，也不是单纯环境。
- 结论：未取得 full lane 全绿基线；B0/B9 必须修测试路径契约，再在 CI 原生布局重跑。

### 当前基线结论

- fast lane 804/804（带 overlay fixture）可作为**冒烟/回归基线**；
- full lane 2575 中 2574 通过，唯一失败是路径契约；
- 不能把当前结果称为“全量测试全绿”。

## 3. 安装 profile 审计

| profile | evolution-all 版本 | bundles | 风险 |
|---|---:|---|---|
| `D:\dsh-homes\desktop\profiles\desktop` | `0.61.0` | 包含 `@lmzhen/dsh-evolution-all` | 与 mirror 0.61.3 差一个补丁版本；生产真机主 profile |
| `D:\dsh-homes\desktop\profiles\web` | `0.50.0` | 包含 `@lmzhen/dsh-evolution-all` | **陈旧**；依赖列表含 `@lmzhen/dsh-evolution-state@0.50.0`（当前树无此物理包，已并入 core）；不能作为 0.61.3 基线 |
| `D:\dsh-homes\web\profiles\web` | `0.61.1` | 未在本次 B0 作为主样本 | 同名不同 home，不能与上面混用；B1 前明确 canary |

结论：

- 真实生产样本是 `D:\dsh-homes\desktop\profiles\desktop` 0.61.0，不是 mirror 0.61.3；
- `D:\dsh-homes\desktop\profiles\web` 是旧安装残留，升级/清理由 B6/发布前处理；
- `D:\dsh-homes\web\profiles\web` 是另一个 0.61.1 profile，不能因为名字都叫 web 就混用；
- B1/B2 的真机验证必须用 desktop 或新建 0.61.3 profile，并写全 home+profile 路径。

## 4. state provider / marker 审计

扫描范围：`D:\dsh-homes\<home>\evolution\state\` 顶层，不做全盘递归。

| home | `.migrated-from-domain.json` | `.migrated-to-store-v2.json` | 活跃介质 |
|---|---|---|---|
| `desktop` | 有（2026-11-22） | 无 | `auto` 经 marker 选 v1 `store`；`store.json` 存在并由当前写入 |
| `lab-dcr85` | 有 | 有 | store-v2 |
| `lab60` | 有 | 无 | v1 store |

结论：

- 生产 `desktop` 仍在 **v1 store**，不是 store-v2；
- B6 不能现在删除 v1 store，必须先迁移 `desktop`（或明确支持旧 profile 只读）；
- 之前“store-v2 唯一权威”是目标，不是现状；
- B1/B4 的迁移测试必须以“desktop 有 `store.json`、无 v2 marker”为真实输入。

## 4.5 入口清单

- 7 个模型工具名称（5 principal + review_done/review_wait）、all/host/agent-preset + conditional gate 工具面、29 command defs、21 route、4 个 panel 注册：见 `B0-entrypoints.md`；
- 结论：旧 family 没有可直接按“平台 skill loader”删除的模型工具；新包 20 个 tool（22 operation）/分组不迁移。

## 5. 安装形态

来自 `bundle-rows.json`：

- `all`：默认完整 bundle；
- `host`：infrastructure bundle（不含 memory/skill model tools）；
- `agent`：preset delta，不是 bundle；
- `all` 与 `host` 互斥，也不能与 agent preset 模型行重复挂载；
- 行 roster 是 YAML 唯一来源，`cordis.patch.yml` 由 `gen-bundle-patches.mjs` 生成。

B9 将给 `bundle-rows.json` 加 schema 与闭包/互斥校验；B0 只记录，不手工改 YAML。

## 6. B0 发现的风险（进入后续批次）

1. **基线版本不一致**：生产 desktop 0.61.0 vs mirror 0.61.3；B1 前需确定 canary profile，不能默默用旧版。
2. **web profile 陈旧且引用已不存在包**：升级路径必须覆盖 `@lmzhen/dsh-evolution-state` 0.50.0 → core 内的迁移。
3. **生产 state 仍 v1 store**：B6 的 3→2 必须从真实 desktop marker 出发，先迁移再退休。
4. **测试路径契约缺陷**：2 个 fast/1 个 full 失败中，`INSTALL.md` 是 CWD 契约，`unit-members.spec.ts` 硬编码 overlay 路径且无法在 mirror 原生布局通过；绿色 fast lane 依赖未跟踪 overlay fixture。必须修测试路径契约并在 CI 原生布局重跑。
5. **能力矩阵未达 21 §B0 的 parity gate**：当前只有 package/name/forms/source/tests，缺 entry/command/tool/route/UI、数据/介质、迁移列；B0 退出不能勾“自动矩阵”当作完成。
6. **B0 交付物仍缺**：全量 gate 基线未跑；`layers.json` 已建初稿但 gate 未加。

## 7. B0 退出条件

- [x] 20 包自动矩阵初稿（package/forms/source/tests，不含入口/介质/迁移列）；
- [x] fast lane 冒烟基线（带环境说明，依赖 overlay fixture）；
- [x] profile/state marker 盘点；
- [x] 模型工具/命令/路由/UI 入口初稿：`B0-entrypoints.md`（已按复核修正为 7 个模型工具/4 panel）；
- [ ] 入口清单评审（skill_manage actions / maintenance_probe 暴露面 / conditional review tools）；
- [ ] 原生布局/CI 的 fast lane 全绿确认；
- [ ] full lane 测试路径契约修复；
- [ ] 生产 canary profile 选择（desktop 升级到 0.61.3 或新建）；
- [ ] 能力矩阵补齐 entry/medium/migration，覆盖 bundle-rows 全部 row（32 all / 25 host）；
- [ ] 全量 gate 基线；
- [x] `layers.json` 初版：`packages/scripts/family-layers.json`（仅数据，B7 加 gate）；
- [ ] 矩阵冻结并由独立复核确认。

在这些完成前，不进入 B1 代码修改。
