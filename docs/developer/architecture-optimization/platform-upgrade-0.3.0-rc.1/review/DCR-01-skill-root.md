# DCR-01 · 技能根迁移到 `<DSH_HOME>/evolution/skills`

状态：**Accepted for implementation（设计基线）**；实现进度：planner/executor 已落 `skill-root-migration.ts`，基础 fixture/collision 通过，真实 home 未迁移。  
日期：2026-12-14  
关联：`05` §5.1、`06` §1/§16、`07` §4、`08` G2.1

## 1. 问题与证据

- 0.3 skill registry 是分层的：最近层同名直接覆盖，rank 只在同层比较。
- 家族 provider 当前挂 profile-root；平台 `skill-filesystem` 在 web-app 由 preset 层装配。
- 因此 `rank 390` 无法保证家族 provider 在跨层同名时胜出；web-app 下平台 filesystem 会直接覆盖家族候选。
- 家族当前 `skillsRoot()` = `<DSH_HOME>/skills`；平台 filesystem 默认根也是 `<DSH_HOME>/skills`。
- 继续依赖 rank/同层比较需要修改平台 preset 装配或覆盖平台行，耦合更高、不可控。

## 2. 决策

家族管理的技能根改为:

```text
<DSH_HOME>/evolution/skills
```

即 `join(evolutionHome(), 'skills')`。平台 `skill-filesystem` 继续使用 `<DSH_HOME>/skills`，两者不重叠。

- 家族 `SkillProvider` 只服务新根；保留同步 `evolution/skill-mutated` invalidate、行级 include/exclude/invocation。
- 平台 filesystem 继续服务旧根的 native/第三方技能；不由家族接管。
- 不再注册跨层 rank shadow；不修改平台 preset 行。

## 3. 方案对比

| 方案 | 问题 |
|---|---|
| 保留旧根 + 依赖 rank 390 | 跨层覆盖，web-app 下失效；不可修 |
| 修改平台 preset 装配/覆盖行 | 侵入平台组合；安装形态/升级脆弱 |
| 家族 provider 扫描两个根 | 双读、双写语义、删除/重命名冲突 |
| **独立根 `evolution/skills`（采用）** | 需一次性迁移，但边界唯一、无 rank 依赖 |

## 4. 数据归属与迁移

家族归属判定（并集，不猜文件名）：

- ~~unit-store 最新 tree manifest 中出现的 skill path~~（2026-12-14 修订：迁移行先于 state/unit-store，启动期不可读；改由 `.hermes-managed` 证据覆盖）；
- `.history/skills/<name>/index.json`；
- `.archive` 的 `.archive-name` / `.archive-reason`；
- `.usage.json` 中的家族记录（migration 模块直接读取该 JSON 的键；不依赖平台 usage 服务，保持纯 plan/executor）；
- `.curator-suppressed.json` 作为家族 sidecar 迁移。

迁移步骤：

1. `withFileLock(home)`。
2. 计算 plan：`move`（家族技能目录 + 家族 sidecar）、`leave`（旧根未归属 native）、`collision`（目标已存在）。
3. dry-run 必须只读；`collision` 非空则 fail loud，不移动。
4. 正式迁移：创建新根；移动 sidecar（`.history`、`.archive`、`.mutations.json`、`.usage.json`、`.curator-suppressed.json`、`.backups`）和已知技能目录；逐项记录 manifest。
5. 写 manifest `<newRoot>/.root-migration.json`（version、oldRoot、newRoot、entries、时间）。
6. 迁移完成前不启用家族 skill provider/读写行；失败不写新根、不删旧根。
7. 旧根未归属项原样保留；不整体 rename。

回滚：

- 读取 manifest，按 entries 逆序移回；目标冲突 fail loud。
- 迁移后若已产生新写入，回滚前先备份；发布前迁移演练不产生用户写入。

## 5. 行为保持

- `07` 的 skill 相关不变量不变：同步 invalidate、行级过滤、history/undo、unit-store 事务。
- 平台 filesystem 的 native 技能不受影响；旧根仍由平台发现。
- 技能搜索/域卡/健康使用家族 provider 的 snapshot；不再依赖 rank。
- `migrate state` 保留用于旧存储；本迁移是独立 step，可由命令/安装前脚本触发。

## 6. 风险与回滚

- 迁移 crash：manifest 未完成/部分移动 → 下次 dry-run 报告半迁移状态，不覆盖；提供 `--rollback`。
- 归因错误：未知项留在旧根，不丢；家族只移动可证明归属项。
- 旧根被平台写入新技能后回滚：先备份，避免覆盖。
- 跨设备 rename：同 home 内，不预期；失败 fail loud，不用 copy 自动兜底（避免非原子）。

## 7. 验收

1. fixture：native + 家族技能 + `.history` + `.archive` + `.usage.json`。
2. dry-run 分类正确；collision fail loud。
3. 正式迁移后家族 provider 只见新根，平台 filesystem 只见旧根 native。
4. 回滚逐项复原；重复执行幂等。
5. 真实 home 演练前备份；迁移后技能创建/更新/历史/撤销/搜索/健康全链路。
6. 不出现双读/双写/rank 依赖。

## 8. 迁移触发（新增决策）

迁移必须在任何家族 skill provider/写行构造**之前**完成；不能等用户手动执行命令。采用一个独立 bootstrap 行：

- 新 row：`evolution-skill-root-migration`，`inject: ['evolutionIo']`，`apply` 为 async；Cordis fiber 会等待 plugin apply 返回的 Promise（`vendor/cordis/src/fiber.ts:162,745`），因此行激活完成 = 迁移完成。
- `apply` 内：HomeAuthority/`withFileLock` → `planSkillRootMigration` → collision 则 fail loud；dry-run 只读；apply 写 manifest。
- 迁移成功后 `ctx.provide('evolutionSkillRootReady', true)` 或等价 ready service；skill provider/tool 行 `inject: ['evolutionSkillRootReady']`，没有 ready 不构造 library。
- 无旧根/已迁移：立即 ready，不写数据。
- 迁移失败：该行抛错，provider 行保持 pending/不激活；宁可技能不可用，也不读半迁移树。
- bundle 行由 G7 加；G2 实现 migration row。

## 9. 实施边界

- 代码归 G2（`skill-store`/`skill-discovery`）；迁移工具可放 core 或 scripts，由 G2 决定。
- 不修改平台 `skill-filesystem`/preset 行。
- 不在运行时保留旧/新双根。
- DCR 变更需重新评审；实现前必须完成 fixture 设计与回滚路径。





## 追加（最终复核后修订，2026-12-14）

- **控制面**：迁移行新增配置 `dryRun` / `rollback`。
  - `dryRun: true`：只计算并记录 plan（move/leave/collision 名称），不写 manifest、不移动、不提供 ready；技能行保持 pending，避免半迁移树被读取。
  - `rollback: true`：按 pending manifest 把已完成 move 逆序回滚到旧根，删除 manifest，不提供 ready；随后去掉该配置重启再迁移。
  - 二者都是启动期控制，不新增命令、不双写。
- **严格失败**：IO 读/列目录/存在性失败不再被当作 empty/false；`migrateSkillRoot` 的 plan 与 apply 在同一个 home-tree 锁内计算与执行；没有 move 项时不再写空 manifest。
- **已关闭（见下节修订）**：迁移行先于 state/unit-store，tree manifest 不作为启动期证据；foreground 未标记技能按既有契约不属于家族管理，保留旧根并由平台 native provider 提供。


### 归属证据修订（2026-12-14）

- 迁移行位于 state/unit-store 行之前，启动期无法读取 unit-store tree manifest；继续把它列为证据会造成“文档承诺、代码没有”的假事实。
- 因此把归属证据收敛为：.hermes-managed、.history/skills/<name>/index.json、.archive 的 .archive-name/.archive-reason、.usage.json 键；sidecar 继续随迁移移动。
- foreground 创建且未写 .hermes-managed 的技能，按既有契约**不属于家族管理**（测试 review-channel-origin.spec.ts 明确“foreground one is not marked”）。它保持在旧 <DSH_HOME>/skills，由平台 filesystem 原生 provider 继续提供；不是丢失，也不迁移。迁移后家族 catalog 只列家族根，平台 native 列表仍列旧根。
- 这与“不猜、不双写、未归属项留给平台”的原则一致；05 已同步修改。
