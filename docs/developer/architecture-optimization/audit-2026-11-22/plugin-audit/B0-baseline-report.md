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

- 初始：166 files / 804 tests，802 pass、2 fail；
  - `evolution-core/tests/platform-line.spec.ts`：`gen-platform-line.mjs --check` 需要仓库根 `platform-line.json`，overlay 根没有；
  - `evolution-merge-ui/tests/settings.client.spec.ts`：测试从 `process.cwd()` 拼 `INSTALL.md`，B0 命令 `cd packages/evolution` 后找不到。
- B0 已修测试路径契约：
  - `unit-members.spec.ts` 改用 `new URL('../src/unit-members.ts', import.meta.url)`；
  - `settings.client.spec.ts` 改为 CWD 候选列表（`INSTALL.md` / `packages/INSTALL.md` / `packages/evolution/INSTALL.md`）。
- 修后：一次 803/804（1 个非路径 flake），重跑 **166 files / 804 tests 全通过**。
- `platform-line.json` 仍是 overlay 根 fixture（repo 外）；这是 overlay 环境缺口，不是产品逻辑。

结论：fast lane 可作冒烟基线，但存在一次未定位的 flake；不能写成“稳定全绿”。

### full lane

命令：

```bash
FAMILY_TIER=full node ../../node_modules/vitest/vitest.mjs run -c scripts/vitest.family.config.mjs
```

结果：

- 第一次：477 files / 2,575 tests，2,574 pass、1 fail（`unit-members.spec.ts` 路径契约，已修）；
- 第二次：2 个 `evolution-merge/tests/target-claim.spec.ts` 失败；单独跑 2/2 通过，说明是并发/时序 flake；
- 第三次（JSON reporter）：477 files / 2,575 tests 全部通过；
- serial full：2,574/2,575，失败 `tool-skill-manage/tests/skill-observations.spec.ts:109`（`skillPlatformVersion` 在快速写入后仍返回旧 version，mtime 粒度 flake）。
- 结论：full lane 有 target-claim 并发 flake + skill-observation mtime flake；不能把单次绿色当稳定基线；B0/B9 需记录/复现，CI 需稳定车道。

原生 mirror 布局仍未能本地运行：① 直接用 overlay vitest 指向 mirror config 失败于 `ERR_MODULE_NOT_FOUND`；② junction `node_modules` 后，发现 mirror 版 `line-adapter.mjs` 把 family root 算成 `<mirror>/harness-0.2.1`（已修为 native `<mirror>/packages`）；③ 补临时 root `tsconfig.base.json`、`vendor` 后 fast lane 进到 237 tests，但 tsconfig paths 继续指 `core/agent`、`interaction/commands` 等平台 source 布局，mirror 没有这些目录，transform 仍失败。结论：native lane 需要完整平台 checkout（CI）而不是 mirror 发布载体；临时 junction/tsconfig/vendor 已清理。

### 当前基线结论

- fast lane 修路径后 804/804，但有一次未定位 flake；可作冒烟基线，不是稳定全绿；
- full lane JSON 跑出 2575/2575，但先前有 target-claim 并发 flake；不能把单次绿色称为稳定全量基线；
- 原生 mirror lane 未取得本地基线；CI/完整 pnpm 环境必须重跑。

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

## 5. Gate 基线（local lane，overlay）

命令：

```bash
cd D:\dsh\harness-rc5\packages\evolution
node scripts/run-gates.mjs local --concurrency 4 --json-out D:\dsh\_b0-gates.json
```

结果：75 gates，pass=64、fail=7、cannotDecide=4、skipped=0。

- fail：`gen-retrieval-contract`、`verify-family-tsconfigs`、`verify-doc-facts`、`verify-gate-manifest`、`gen-install-counts`、`verify-package-map`、`gen-line-manifest`；
- cannotDecide：`smoke-built-entries`（artifact absent）、`verify-manifest-uniformity`（overlay 根缺 package.json）、`verify-write-inventory`（`<plane home>` 未声明）、`verify-health-admission`（corpora user=0/platform=0）；
- triage：6/7 fail 是 overlay 双布局/CWD/脚本根路径（`verify-family-tsconfigs` 报 0 source、`verify-doc-facts` 找 overlay 下 `packages/`、`verify-gate-manifest` 缺 mirror family-facts、`gen-install-counts` README 无 marker、`verify-package-map` 找 overlay `packages/README.md`、`gen-line-manifest` 扫 `D:\dsh\packages`）；`gen-retrieval-contract` 报两个 generated 文件 stale，是唯一候选代码生成漂移，进 B9。
- 结论：local gate 基线记录完整，但 7 fail 的 6 个是环境、1 个是生成物漂移；不能当 gate 全绿，也不能据此改产品。

## 6. 安装形态

来自 `bundle-rows.json`：

- `all`：默认完整 bundle；
- `host`：infrastructure bundle（不含 memory/skill model tools）；
- `agent`：preset delta，不是 bundle；
- `all` 与 `host` 互斥，也不能与 agent preset 模型行重复挂载；
- 行 roster 是 YAML 唯一来源，`cordis.patch.yml` 由 `gen-bundle-patches.mjs` 生成。

B9 将给 `bundle-rows.json` 加 schema 与闭包/互斥校验；B0 只记录，不手工改 YAML。

## 7. B0 发现的风险（进入后续批次）

1. **基线版本不一致**：生产 desktop 0.61.0 vs mirror 0.61.3；B0 已建独立 canary `D:\dsh-homes\lab-b0\profiles\b0`（all@0.61.3，dump-config 通过），不动生产 profile。
2. **web profile 陈旧且引用已不存在包**：升级路径必须覆盖 `@lmzhen/dsh-evolution-state` 0.50.0 → core 内的迁移。
3. **生产 state 仍 v1 store**：B6 的 3→2 必须从真实 desktop marker 出发，先迁移再退休。
4. **测试基线仍有 flake/环境缺口**：`unit-members`/`settings` 路径已修；fast 修后仍有一次未定位 flake，full 有 target-claim 并发 flake（未定为产品 race，仍属未解决测试债）；`platform-line.json` 仍是 overlay fixture；原生 mirror lane 未跑通。
5. **能力矩阵已有 entry/medium/migration 列，但仍需逐行评审/冻结**；`bundleRows` 已进 JSON（32 all / 25 host）。
6. **B0 交付物缺口**：local gate 基线已记录（64 pass / 7 fail / 4 cannotDecide）但 7 fail 未 triage；`layers.json` 已建初稿但 gate 未加。

## 8. B0 退出条件

- [x] 20 包自动矩阵初稿（package/forms/source/tests + bundleRows + entry/medium/migration）；
- [x] fast lane 冒烟基线（带环境说明，依赖 overlay fixture）；
- [x] profile/state marker 盘点；
- [x] 模型工具/命令/路由/UI 入口初稿：`B0-entrypoints.md`（已按复核修正为 7 个模型工具/4 panel）；
- [x] 入口清单初评：7 个模型工具、4 panel、29 command、21 route；skill_manage action 分档/维护探针收窄留 B8 决策；
- [ ] 原生布局/CI fast lane 全绿：按 `B0-freeze-decision.md` 后移为 B1 合并硬门；
- [x] full lane 测试路径契约修复（unit-members/settings）；仍待稳定 flake 基线；
- [x] canary profile：`D:\dsh-homes\lab-b0\profiles\b0`，all@0.61.3，dump-config 通过；未 boot；
- [x] 能力矩阵补齐 entry/medium/migration + bundleRows（32 all / 25 host），已冻结；
- [x] local gate 基线已记录并 triage：64 pass / 7 fail（6 环境 + 1 generated stale）/ 4 cannotDecide；
- [x] `layers.json` 初版：`packages/scripts/family-layers.json`（仅数据，B7 加 gate）；
- [x] 矩阵冻结：独立复核后修正，按 `B0-freeze-decision.md` 条件冻结，B1 可开始。

B0 条件冻结：B1 设计已写；B1 代码开始前须遵守 `B0-freeze-decision.md`（native/CI 绿为 B1 合并门，不是编码门）。
