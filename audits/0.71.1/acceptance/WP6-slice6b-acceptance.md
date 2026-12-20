# WP6 Slice 6B 验收：Curator/Merge 可选 LLM 端口延迟动态获取（late provide/HMR）

- 日期：2026-12-19；设计：[WP6-slice6b-lazy-model-ports.md](../design/WP6-slice6b-lazy-model-ports.md)
- 状态：**Slice 6B 完成**；WP6 仍进行中
- 覆盖：`05 F11`（curator/merge 可选 llm 一次性快照）

## 修改

- `src/domain/merge/service.ts`：
  - `MergeAuxModelPort` 增可选 `available?(): boolean`
  - `status().screening.auxModel.available` 使用 `this.#auxModel?.available?.() ?? (this.#auxModel !== undefined)`（custom 无 available 的测试 port 仍视为可用）
  - `author()` 仅当 `#auxModel !== undefined && (available?.() ?? true)` 才运行 AuxModel 二次复核；未配置/不可用时保持原“deterministic only”行为（不误报 AUX_REJECTED）
- `src/rows/merge.ts`：
  - 不再 apply 时快照 `createMergeAuxModelPort(host.config, ctx.get('llm'))`
  - 传稳定 lazy auxModel：`available()` 每次重新检查 live llm/config；`review()` 每次重新创建端口，缺失返回 `{ok:false,reason:'AUX_UNAVAILABLE: merge aux model is not configured'}`（正常仅在 available 为 true 时被调用）
- `src/rows/curator.ts`：
  - 不再 apply 时快照 curator model port
  - 传稳定 lazy model：`complete()` 每次 `ctx.get('llm')` + live config 重建 port；缺失 reject Error，domain #nominate catch → unavailable NEEDS_LIVE_SESSION（不假成功）

## 测试

`tests/merge/row.test.ts` 新增 `WP6 merge row reports aux availability from late-provided llm without re-applying the row`：

- apply 时 services 无 llm → `status().screening.auxModel.available === false`
- 之后设置 `services.llm`（stream 返回 `{"ok":true}`）→ 不重新 apply，下一次 status 读取 available === true
- 既有 merge row 成功路径（无 llm 时 deterministic-only 仍成功生成 Proposal）回归通过

## 验证（2026-12-19）

- 定向：merge row（5/5）、merge approval-undo、curator 全套（含 llmReview unavailable/available 测试）通过
- 全量默认测试：**572/572 pass，0 fail，0 skipped**（lab `wp6-slice6b-full.log`）
- `verify-budget`：`verdict 0`，violations=[]；`src.total 40,806/50,000`、`src.rows 1,493/1,500`（很紧）、`src.domain 17,475/30,000`、`src.maxFile 599/600`、`tests.lines 21,556/55,000`
- 未发布、未打 tag

## 说明 / 剩余

- Curator lazy port 未单独写 late-provide row 级回归（domain llmReview 测试覆盖无端口/有端口行为）；代码路径直接动态 `ctx.get('llm')`。
- WP6 剩余：SettingsRegistry/config 单一源/DTO 生成、F12 disposer、F09/F10 等；不可在 rows 预算内再堆代码，后续改动优先提取/净减。
