# B7 设计：core 层边界、manifest 派生、skill 真源

- 日期：2026-11-30
- 状态：B7 P1 收口；服务类型/SkillLibrary 拆分（P2）留 B9 清理
- 范围：21 的 B7（P1-13/P1-19 + P2）
- 不变量：core 分层方向单一；根 barrel 只减不增；tree manifest 只做派生诊断；skill 读决策只信 snapshot/tree；服务定义有类型，不靠 `as unknown as`。

## 1. 分层

新增 `packages/evolution-core/layers.json`：

```
primitives: errors/numeric/text/json/atomic helpers
io:         io.ts/io-*/store/scoped-*
state:      state/*, store/*
skill:      skill-*, unit-*, mutation-*
platform:   evolution-platform imports only at adapter edges
```

规则：

- `primitives` 不得 import `io/state/skill`；
- `io` 可 import primitives，不得 import state/skill；
- `state` 可 import primitives/io，不得 import skill；
- `skill` 可 import 所有下层；
- 目录/文件到层的映射写在 `layers.json`，gate 读取它，不把规则写死在脚本里。

新增 gate：`verify-core-layers.mjs`（或并入现有 gate），扫描 core 内相对 import，违反方向即红；allowlist 只减。

## 1.1 已实施（2026-11-30）

- `packages/evolution-core/layers.json` 定义 primitives/io/state/skill 规则；
- `verify-io-single-default.mjs` 读取该文件，扫描 core 内相对 import；
- type-only import 不参与方向判定；
- 当前 core 无反向 import，gate 通过。

## 2. 根 barrel（已实施）

- `packages/scripts/root-barrel-baseline.json` 固化当前 76 条根 export；
- gate 要求当前 index 的 export 行是 baseline 的子集；新增行即红，删除允许；

### 原设计

- `evolution-core/src/index.ts` 只减不增；
- 新模块必须从子路径导出，不默认进根；
- `unused-export` allowlist 只能删条目；
- gate 对新增根 export 报红，除非同批更新 allowlist 并说明。

## 3. tree manifest 派生（状态已加）

- `SkillLibrary.manifestStatus()` 返回 `{degraded,lastError,pending}`；publish 失败置 degraded，成功后清空；
- 读决策仍然只信 snapshot/tree。

### 原设计

现状：`skill-store` flush 时每 unit 全树扫描并写 manifest，读决策只看 snapshot。

目标：

- manifest 是**派生诊断**，不是权威；
- flush 只合并本批 delta，不重扫全树；
- 写失败显式 `manifest-degraded` 诊断，不影响写成功；
- 读决策只信 snapshot/tree，缺失 manifest 不降级读行为；
- 测试：delta 合并、损坏 manifest 仍可读、flush 失败标记。

## 4. SkillLibrary 拆分

按用例抽模块：

- `skill/restructure`；
- `skill/snapshot`；
- `skill/merge-commit`（`commitMerge` 切四段私有函数）；
- 保留 `skill-store` 入口和现有公共 API。

原则：行为不变，只拆文件；不新增抽象层，不复制逻辑。

## 5. YAML 单一 Loader（已实施）

- 源码只剩 `yaml` 一套 parser；`js-yaml` / `@types/js-yaml` 依赖已从 `evolution-core/package.json` 删除；
- 不再有第二套解析器可漂移。

### 原设计


两套解析器收敛到 `evolution-platform` 的一个 Loader 方言：

- 同一 parse/emit 入口；
- round-trip 测试覆盖 comments/anchors 的最小集；
- 删除第二套依赖。

## 6. 服务定义

`evolutionMerge` 等服务补 `declare module '@deepseek-ai/cordis'` 类型，删除调用点 `as unknown as`；类型不匹配时改定义，不在调用点强转。

## 7. 影响文件

- `packages/evolution-core/src/index.ts`、`layers.json`；
- `skill-store.ts`、`store/tree-manifest.ts`、`unit-kernel.ts`；
- `evolution-platform` YAML loader；
- `evolution-merge` 服务定义；
- 测试：core 层 gate、manifest delta/降级、skill 子集、YAML round-trip。

## 8. 失败负例

| 场景 | 期望 |
|---|---|
| primitives import state | gate 红 |
| 新增根 export 未登记 | gate 红 |
| manifest 写失败 | 写成功 + `manifest-degraded` |
| manifest 损坏 | 读仍走 snapshot/tree |
| YAML 方言不一致 | round-trip 红 |

## 9. 回退

- 分层 gate 先 warn 后 block；allowlist 保留已知违规，逐批删；
- manifest 失败只降级诊断，不影响写；
- 拆分只动文件，不改行为；每步可 revert。

## 9.1 当前结论

- P1：layers gate、root barrel 只减、YAML 单源、manifest 派生/degraded 状态均已落地；
- P2：`evolutionMerge` 服务类型、`SkillLibrary` 文件拆分属于结构性清理，不阻塞 B7 P1，登记到 B9。

## 10. 验收

- layer gate 绿；
- root export 只减；
- manifest delta/降级测试；
- skill 语义子集不回归；
- YAML round-trip；
- fast/full lane 绿，独立复核 P0/P1=0。
