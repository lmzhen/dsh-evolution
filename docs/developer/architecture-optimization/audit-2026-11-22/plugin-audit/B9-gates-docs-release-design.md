# B9 设计：门禁、文档、发布

- 日期：2026-11-30
- 状态：vendor test 入口已落地；6 个 single-source 门禁已并为一个声明式 scanner（§1.2）；gate 合并之外的 schema/文档/发布待续
- 范围：21 的 B9（P1-16/17 + P2/P3）
- 不变量：门禁脚本数量下降、规则声明式、发布证据与 claim 同层、vendor test 进门禁、fresh profile 验收。

## 1. 现状

- 家族有 6 个 `verify-*-single-source` 脚本 + 一套 `guards.mjs`/`gate-manifest`；
- `verify-io-single-default` 已被扩展为 IO/锁/分层/barrel/fallback/文案/locale 的复合门禁；
- vendored engine 有 `node --test`，但需要 `mergeModelsRoot` 的 int8 模型；当前本机模型根缺失，vendor 套件不能直接跑；
- `bundle-rows.json` 与 host/all spec 体积大；
- 文档仍含历史批次描述，未生成当前包/层/path 图；
- 发布链：tag CI + OIDC，scope `@lmzhen`，不建 GitHub Release。

## 1.1 已实施（2026-11-30）

- 新增 `packages/scripts/vendor-engine-test.mjs`；
- 有模型时跑 `node --test`，无模型时输出 `SKIP — model root missing ...` 并退出 0；
- `package.json` 增加 `test:vendor`；
- 当前本机缺 `potion-multilingual-128M-int8`，所以状态是显式 SKIP，不是 pass。

## 1.2 已实施（2026-11-30，门禁合并）

- 6 个 `verify-*-single-source.mjs` 合并为 `packages/scripts/verify-single-source.mjs`：规则表 6 组（predicate / source-text / atomic-write / composer / subagent / store），逐条保留原 globs、禁止/必需正则、home 豁免与真空判据；通用引擎只认 `checks[]` 数据，`--self-test` 用 13 个合成样例证明每个网可红/可绿。
- 6 个旧脚本删除；合并行沿用旧 gate-35，其余 5 行（37/38/39/52/90）退役。表 id 按 `gen-gate-manifest` 的连续性要求重排：表行 95 → 89，gate 总数 103 → 97。
- 另删无行为外部行 gate-78（gate-23 的完全重复行，其自身 reason 写明"retire the row with the next table renumber"）。gate-33（六生成器复合文字行）保留：它在合并行之前，删它会先把合并行挤出指令要求的 gate-35 槽位。
- 变异记录迁移到合并行：5 条 `checkMutations` 由 `verify-mutations --only gate-35` 全部复证为 PROVEN RED；checks fact / gate-manifest / check-taxonomy 重置生成，`family-facts.json` 中按 check id 索引的授权表随之重排。
- probe ledger 已按合并后 probe 文件重算：`verify-check-registry --strict` 8/8 axes 通过（23/23 signatures）。
- 验收：`verify-single-source`、`gen-gate-manifest --check`、`verify-gate-manifest`、`gen-checks-fact --check`、`verify-doc-facts --strict --require-repo-docs`、`verify-probes`、`verify-traceability --strict` 全绿。`verify-layout-sync-local` 仍红是预期的镜像先改、构建线未同步。

## 1.3 构建演练（2026-11-30）

- overlay `node packages/evolution/scripts/build-lib.mjs` 成功：server lib + client bundles 全部写出（evolution-ui client 482.60 kB / gzip 130.28 kB 等）；
- 这是构建链证据，不是发布；未 bump/tag/publish。

## 1.4 fresh web profile 验收（2026-11-30）

- 20 个 tarball 安装到 lab-b9，fresh profile 启动成功；
- 模型选择、会话、`/evolution doctor` / `/evolution merge doctor` 均可用；
- 发现并修复：
  - io-platform 在 workspace-write sandbox 下无法写 family home → io-node 恢复唯一 default；
  - fresh merge state bootstrap 顺序错误 → 新增测试；
- 复核 P2-1 已复验：`state-auto` 6/6、`store-migration` 10/10、`store-provider` 5/5（overlay 本地）；
- **full lane 串行全绿**：2594/2594（`--maxWorkers=1`；并行模式下 curator/installer 的已知时序 flake 不再出现）；
- UI 截图已入库：`evidence/b9-*.png`；
- **已发布 0.62.0**：tag `v0.62.0`，release run `46430105542`；validate / cohort / pack / publish / verify published bytes 全绿（verify 首跑因 npm 传播 404，rerun 后 PASS）；20 包 `@lmzhen/*@0.62.0` 在 registry，latest=0.62.0；不建 GitHub Release。
- **发布后 fresh registry profile**：`D:\dsh-homes\post-0620\profiles\fresh` 从 npm 安装 20 包全 0.62.0；host 启动成功；`/api/dsh-evolution/diagnostics` 返回 family-version=0.62.0、platform-pairing ok、platform-services ok。
- **已发布 0.62.1**：tag `v0.62.1`，release run `46452622431`（cohort 首跑 test-only ENOENT flake，rerun 后全绿）；20 包 `@lmzhen/*@0.62.1` latest=0.62.1；本版只改 `DEFAULT_REVIEW_TIMEOUT_MS` 120s→300s、README 与默认值测试；issue #27 已回复并附 3080 长会话 aux 实测（616k 前缀，3 请求，`cacheReadTokens=619136`，`inputTokens=327`，约 11.8s completed）。
- **已发布 0.62.2**：tag `v0.62.2`，release run `46460616145`（validate/verify 各遇一次 test-only ENOENT 与 npm 传播 404，rerun 后全绿）；aux review 进程内并发从 2 提到 8（`AUX_REVIEW_CONCURRENCY`），README/测试同步；issue #27 已补充说明。
- **已发布 0.62.3**：tag `v0.62.3`，release run `46556773455` 全绿；aux review 改为先准入后快照——排队不冻结前缀、排队预算 30s 与 review timeout 分离、准入后校验触发 seq、review 请求携带 parent sessionId；从机制上消除“排队等缓存过期 + timeout 被排队吃掉”；issue #27 已补充架构说明。
- **已发布 0.62.4**：tag `v0.62.4`，release run `46561734966` 全绿；修正 0.62.3 的边界漂移：删除 aux 并发队列/信号量、快照在任何 await 前同步冻结、阈值计数与 advanceReview 同一 state 事务清零、删除排程后 consumeReviewDebt 与 state.rerun 中途重跑；三个不变量（同边界单发、冻结点=清零点、无中途快照）由代码结构保证；issue #27 已更正说明。


## 1.5 vendor 模型与 scan 功能验证（2026-11-30）

- `skill-merge models ensure --models-dir D:\dsh\skill-merge\models` 完成：下载 1 / 构建 3 / 就位 0；
- 模型目录包含 int8 + pca64-int8 + fp32/fp16/pca64；
- **功能层 scan 成功**：
  `node bin/skill-merge.js scan --corpus D:\dsh-homes\desktop\skills --out ... --embed-local ...int8 --embed-local-last ...pca64-int8 --judge stub`
  → 51 技能、17 候选对、MERGE 4 / UNDECIDED 0 / KEEP 13；
- **vendor 单元测试在 Windows 上 9 个失败**：模型产物 config.json 用 CRLF（287 bytes），parity fixture 用 LF（274 bytes）；这是 Windows checkout/EOL 的平台差异，Linux CI 预计为 LF 通过。不能据此判定产品失败，但 Windows 本地不能宣称 vendor 套件全绿；release gate 以 Linux CI 为准。

## 2. 门禁收敛

### 2.1 声明式 scanner

把 6 个 `verify-*-single-source` 合并为一个 `verify-single-source.mjs`：

```
rules: [
  { id, globs, forbidden?: regex, required?: regex, allow?: globs, note }
]
```

- 规则表数据化，不再一脚本一逻辑；
- 每条规则保留原 drill 语义；
- gate id 数量下降：6 个脚本 gate → 1 个；退役的脚本删除。

### 2.2 删除无行为 gate

- 只断言“函数存在/字符串出现”的 gate 删除；
- 保留：
  - 运行器 gate；
  - 变异/drill gate；
  - 发布字节/证据 gate；
- gate 总数目标：≤ 90（当前 97；表行 89）。

### 2.3 vendor test

- `node --test vendor/skill-merge-pipeline/test/*.test.js` 进入 `pre-tag` 车道；
- 需要模型时，测试启动前检查 `mergeModelsRoot`，缺失则 **skip + 明确原因**，不伪造 pass；
- release evidence 记录 vendor 测试状态和模型根；
- 当前本机模型根缺失，登记为发布前阻塞项（需恢复 `potion-multilingual-128M-int8`）。

### 2.4 bundle schema

- `bundle-rows.json` 用 zod/JSON-Schema 校验；
- host/all `cordis.patch.yml` 大 spec 收敛为：
  - schema 校验；
  - 闭包/互斥两条行为测试。

## 3. 文档

- `docs/developer/architecture.md` 拆“当前/历史”；
- 生成包/层/path 图，删死 path；
- 发布 evidence、迁移/回退、UI 验收同层；
- `packages/INSTALL.md` 更新 v1→v2 自动迁移、两 provider、fallback 表、locale。

## 4. 发布

- 旧 family 小版本；不发布新包；
- 版本号由用户确认；
- tag CI + OIDC，scope `@lmzhen`，不建 GitHub Release；
- fresh npm profile：
  - 安装、诊断、合并建议；
  - Key 空/有/无效/清除；
  - 降级可见；
- UI 真机截图：主面板、设置、merge；
- 回退演练：旧版本读取 v1 字节/MVCC head 边界写入 release notes。

## 5. 验收

- 全量 gates 绿；
- vendor test 状态有证据；
- bundle schema；
- release evidence 与 claim 同层；
- 全量 spec、构建、CI static/unit/release 绿；
- 独立复核 P0/P1=0。
