# DCR-85 发布就绪与剩余缺口

- 日期：2026-11-30
- 状态：**已放弃发布；路线回退旧 family（2026-11-30）**
- 决定：见 `20-rollback-decision-and-new-plan.md`
- 产品包：`packages/evolution`（`@lmzhen/dsh-evolution`，`0.0.0-refactor`，private）

## 1. 已完成（有证据）

### 包内质量

- 103 个测试 / 28 文件，overlay vitest 全绿；
- `tsc --strict`、`tsc -p` 通过；
- 最终审计两轮：`final-package-audit`、`final-audit-2`，P0=0、P1=0；
- 89 文件 tarball，包含 `lib/types/index.js|d.ts`、`cordis.patch.yml`。

### 架构收敛

- 单产品包、单入口、单 operation 表、单 runtime root；
- 单 FileKernel + NodeFsPort + HomeFence；单 object 文本信封；
- 幂等结果持久化、GC fence、head/commit/object 完整性、恢复、输入 schema；
- 纯插件侧：不修改平台、不要求新平台 API、不 fork。

### 真实 host

- 从 web profile 复制 `evo-test`，移除旧 family bundle，安装新包；
- `dsh --profile evo-test --port 64001 --no-open` 启动；
- 新 store 写入 `<profile.home>/dsh-evolution`；
- token 登录后：
  - `GET /api/dsh-evolution/skills` → `{"skills":[]}`
  - `POST /api/dsh-evolution/skills/create` → 创建 `live-skill`
  - 再次 GET → 返回该 skill
- 测试后停止进程、删除测试 profile/store，旧 family 状态未改。

### 迁移

- 旧 home 只读导入 102 条（46 skills + 38 runs + 1 queue + 17 curation），二次 0/102/0；
- 二进制 skill 整条 failed；report runId/路径校验；marker/checksum。

## 2. 未完成（发布门）

| 门 | 状态 | 缺口 |
|---|---|---|
| client 插件/UI | 最小实现已验证 | `src/client/index.ts` 注册 settings section；`build-client.mjs` 生成 `lib/client.js`；真实 web shell 出现 `Evolution` 设置页，截图 `evidence/dcr85-evolution-settings.png`；package `build` 已串联 tsc+client；release 流水线尚未调用该脚本 |
| 模型发起 tool 调用 | 未验证 | 只验证了 tool handler 结构调用 |
| tool 面收敛 | 部分 | 22→20：activity.append / usage.increment 已退出模型面；待决策 skills.list/get 接官方 provider、discovery 三件暂停、usage 域去留；104/104 测试 |
| fresh npm registry 安装 | 未验证 | 包仍 private/0.0.0；release 链未注册 |
| 旧 20 包 cutover | 未做 | 旧 family 仍是 0.61.3 生产路径 |
| release 链 | 干跑通过 | `build-lib.mjs` 全量成功；`prepare-release --dev-build` 打包 21 包，新包 94 文件；仍需 final version/private=false/正式 release evidence/CI |
| CI static/unit/release | 未跑 | 只跑了包内 overlay 测试 |
| 真机 UI 截图 | 已完成（最小面板） | `evidence/dcr85-evolution-settings.png`；已展示 skill 列表与刷新；编辑/合并等完整功能面板仍缺 |
| HMR / 双进程读 | 未验收 | 单进程 boot/API 已验 |

## 3. 为什么不能直接发布

1. **client 是产品的一半**：09 目标要求一个 client plugin；现在只有 host + view-model。没有 UI，用户装上去只能用命令/工具，不是完整产品。
2. **release 链仍面向旧 20 包**：新包在 `packages/evolution` 根目录，`build-lib.mjs`/`build-client.mjs` 只扫描子目录；要发布必须改 release 脚本或移动包，属于结构性 cutover。
3. **旧包仍生产**：直接发新包会出现双 family/双命令/双 store 风险；必须一次 cutover + 回退方案。
4. **fresh registry 未验**：当前只有本地 tarball/复制 profile 的 boot，不等于 npm 新装。

## 4. 可行选项

### A. 缩减范围：先发 host-only（需要你批准）

- 只发布 host 包/命令/tool/route；
- 明确“无 UI”是产品边界；
- 旧 family 保留一个过渡版本，新包并行安装需互斥；
- 优点：可在少量轮次内完成 release 链、fresh 安装、cutover 预演；
- 缺点：不满足原 09/验收门的 client/UI 项。

### B. 继续完整目标（需要更多轮次）

- 实现 client 插件 + 真实面板；
- 把新包纳入 build-client/build-lib/publish；
- 旧包 cutover/回退；
- fresh profile + UI 截图 + CI gates；
- 预计不是当前 9 轮能完成的量。

### C. 不发版

- 保留参考实现与设计；
- 旧 0.61.3 继续生产；
- 明确 DCR-85 未完成。

## 5. 建议

按“可行范围最优”：

1. 先选 **A** 或 **B**；
2. 若选 A：我继续做 release 链注册、fresh tarball 安装、host-only cutover 预演、P2 收尾，然后请你确认版本/发布；
3. 若选 B：把 client 作为下一阶段，不假装当前已满足发布门。

在范围决定前，不做版本 bump、不打 tag、不触发发布。
