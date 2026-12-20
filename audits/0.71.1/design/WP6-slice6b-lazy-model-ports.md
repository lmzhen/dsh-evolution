# WP6 Slice 6B 设计：Curator/Merge 可选 LLM 端口延迟动态获取（late provide/HMR）

## 读文档 / 定性

- 输入：WP6 配置/服务生命周期；`05 F11`：`rows/curator.ts` 在 apply 时 `createCuratorModelPort(host.config, ctx.get('llm'))` 一次快照；`rows/merge.ts` 同理 `createMergeAuxModelPort(...ctx.get('llm'))`；若 llm 服务晚提供/热替换，curator 永久无 model（always unavailable），merge 永久无 aux model 或使用旧 stream。
- 目标：两个 row 传给 domain service 的 port 变为稳定 lazy 对象，每次可用性检查/调用时重新 `ctx.get('llm')` 并用 live config 创建平台 port；无 llm 时：curator complete reject（domain #nominate catch → unavailable NEEDS_LIVE_SESSION，不假成功），merge `available()` false / `review()` 返回 `{ok:false, reason:'AUX_UNAVAILABLE: merge aux model is not configured'}`；有 llm 后立即生效（无需重启 row）。旧提供的 stream 替换也每次取新服务。

## 设计

- `src/domain/merge/service.ts`：`MergeAuxModelPort` 增加可选 `available?(): boolean`；`status()` screening.auxModel.available 用 `this.#auxModel?.available?.() ?? (this.#auxModel !== undefined)`（custom test port 无 available 仍 true，保持既有）。
- `src/rows/merge.ts`：`const auxModel = { available: () => createMergeAuxModelPort(host.config, ctx.get('llm')) !== undefined, async review(input) { const live=createMergeAuxModelPort(host.config,ctx.get('llm')); return live===undefined ? {ok:false,reason:'AUX_UNAVAILABLE: merge aux model is not configured'} : live.review(input) } }`；MergeService options 始终传 auxModel（lazy 能力判断）。
- `src/rows/curator.ts`：`const model = { complete(input) { const live=createCuratorModelPort(host.config,ctx.get('llm')); return live===undefined ? Promise.reject(new Error('curator model unavailable: no live llm service')) : live.complete(input) } }`；CuratorService deps 始终传 model（每次调用动态创建）。注意 domain catch 将失败标为 unavailable NEEDS_LIVE_SESSION。
- 测试：`tests/merge/row.test.ts` 追加：
  - rowContext services 初始无 llm；apply；`service.status().screening.auxModel.available === false`；设置 `services.llm = { async *stream() { yield text-delta '{"ok":true,"reason":""}'; yield finish stop } }`；再次 status available === true；执行真实 merge aux review（可跑已有 pair scenario或直接 status + maybe service author? 简化为 status transition，加一个直接 review through service? 已足够证明动态）。
  - 现有 merge row tests 仍过。
  - Curator late llm: 可加 `tests/rows/curator-model-lazy.test.ts` 若 harness 可用；至少 type/run tests；或通过行 apply 检查 service 存在。如果无便捷 harness，记录测试覆盖 merge + domain tests；curator 动态代码简单。
- 验收：定向 merge/rows/curator tests + 全量；budget（rows 接近 1500，需保持 <=1500）；PROGRESS WP6 更新。
