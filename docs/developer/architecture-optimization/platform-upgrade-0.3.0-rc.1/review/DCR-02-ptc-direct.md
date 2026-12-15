# DCR-02：审查 PTC 去子会话，直连 ctx.ptcRuntime

状态：Implemented（2026-12-14）；真机验收待 G3 门
关联：G3、05 §PTC、07 PTC 行为合同、review/03、review/06

## 1. 证据

- 0.3 的 `Session` 是纯类型；`Session.create` 已移除。`evolution-platform/src/review-child.ts` 以值导入 `Session`，编译失败：
  `review-child.ts(109,106): 'Session' only refers to a type, but is being used as a value here.`
- `review-child.ts` 还动态探测 `@deepseek-ai/dsh-tool-executor-ptc`；该旧 executor 不是 0.3 的 PTC 入口。0.3 的 PTC 由 `ctx.ptcRuntime` 服务提供：
  - `ptc-runtime/src/index.ts`：`resolve(request): PtcRunSpec`、`run(spec): Promise<PtcRunResult>`。
  - 绑定命名空间 `{ global, functions }`；函数签名为 `(args, signal) => Promise<PtcJsonValue>`。
- 当前 `PtcReviewToolHost` 依赖 child agent 的 `ctx.tools.execute`：
  - child 的 `run_code` 通过旧 executor 执行；
  - nested `tool/ptc-dispatch` 写入 child Session；
  - review 通过 child session id 前缀把写入标成 `background_review`。
- 这套链路在 0.3 已无合法入口；必须删除 child Session，否则只能继续伪造 Session/executor。

## 2. 决策

- 删除 `evolution-platform/src/review-child.ts`、其导出、`review-child-origin.spec.ts`，以及 review 中所有 `createReviewChildAgent`/`markReviewChannel`/child session 事件监听。
- `PtcReviewToolHost` 改为 `PtcReviewChannelHost`，直接使用 `ctx.ptcRuntime.resolve/run`：
  - 不创建 child Session，不写任何 session 事件；
  - 不依赖旧 `@deepseek-ai/dsh-tool-executor-ptc`。
- `run_code` 仍是模型唯一可见工具；PTC program 的 `tools` 绑定由 review channel 构造：
  - `AUX_TOOL_ALLOW` 内的原生工具：调用 `ctx.tools.execute({ calls, signal, agent: parentAgent })`，把 `value` 转成 lossless JSON 返回；失败抛错，PTC runtime 将其变成 binding rejection。
  - `review_done` / `review_wait`：直接写本 channel 的 control 并调用 `ReviewWriteLocks`，不注册全局工具。
- 模型可见的 PTC SDK 已有：review 的 frozen parent prefix 携带父会话的 PTC SDK；channel 只追加 review 协议与 `review_done`/`review_wait` 签名，不再调用 `systemPrompt.assemble` 为 child 重建 SDK。
- review 写入归属：channel 的 execute 在 `withReviewContext` 外层的 review 循环内运行；binding 调用必须显式包在同一个 review context 中，保证 `resolveExecOrigins` 得到 `background_review`，不能依赖 child session 标记。
- nested action 审计：binding 包装器在每次调用前/后回调 `onNested(name, args, isError)`，index 用它填充 `ptcNestedActions`；不再从 `session/event` 读取 `tool/ptc-dispatch`。

## 3. 接口

```ts
interface PtcReviewChannelHost {
  channel(
    taskId: string,
    parentAgent: unknown,
    visibleTools: readonly ToolSchema[],
    allowedTools: ReadonlySet<string>,
    onNested: (name: string, args: unknown, isError: boolean) => void,
  ): Promise<ReviewToolChannel & { control: PtcReviewControl; dispose(): void }>
  dispose(): void
}
```

`ReviewToolChannel.execute(calls, signal)`：
- 对每个 `run_code` 调用，解析 `{ code, description }`；
- `spec = runtime.resolve({ program: code, bindings: [{ global: 'tools', functions }], cwd, signal })`；
- `result = await runtime.run(spec)`；
- 输出：`PtcOutput` 文本按序拼接；`result.error` → `isError: true`；value 非空时附 JSON 文本；
- 非 `run_code` 调用按不可用结果拒绝（与 native channel 一致）。

## 4. 失败与回滚

- `ctx.ptcRuntime` 缺失 → channel 构造抛 `PTC_UNAVAILABLE`；review start catch 记录日志，debt 保持 latched，不产生 completed review。
- runtime `resolve` 拒绝（cwd/参数非法）→ 该次 run_code 成为 `isError` outcome；review 可继续或按模型行为结束。
- `review_done` 缺失 → completion 不成立，按 maxRounds/timeout 结束为 partial/failed，绝不伪 completed。
- 任何 binding rejection 不得写 parent Session；没有 child session 可残留。
- 回滚：revert 本 DCR 的代码改动即可；不涉及持久数据迁移。

## 5. 验收

- `grep -R "review-child|createReviewChildAgent|tool-executor-ptc" packages --include=*.ts` 无残留。
- 定向编译无 `Session` value / executor 探测错误。
- 真实 PTC 会话跑一次 aux review：
  - parent session seq 不变；
  - review 的 skill/memory 写入 origin 为 `background_review`；
  - `review_done` 完成，actions 与 nested calls 对齐；
  - 无 `tool/ptc-dispatch` 写入 parent。
- runtime 缺失时 review 记失败并保留 debt，下一次 boundary 重试。
- 行为合同不变：frozen prefix、no parent append、prefix cache reuse、阈值/清零/一次 completion 均保持。

## 6. 实施顺序

1. 新增 `PtcReviewChannelHost`（先用最小 TypeScript 绑定，SDK 沿用父 prefix）。
2. index 接线：删除 child 创建/mark/event listener，传 parentAgent + onNested。
3. 删除 review-child.ts 与导出/测试；清理 platform 包 exports。
4. 定向编译 + 单测（无 Session、binding 错误、review_done、nested action、origin）。
5. 真实 0.3 宿主 PTC review。


## 追加（最终复核后修订，2026-12-14）

- 复核发现：父会话是 PTC root 时，直接以父 Agent 调 `ctx.tools.execute` 会被 PTC root 以 `UNKNOWN_TOOL` 拒绝（PTC root 只提供 `run_code`）。
- 修订：PTC review channel 为原生 review 工具建立**独立 scope + NativeToolRegistry**，以 `Object.create(parentAgent)` 的 review agent view 作为 scope key；该 view 共享父 Session（**不创建 child Session**），因此审批/工作目录/写入 origin 仍走父身份，但工具执行选中 native root。
- SDK/instruction：冻结父前缀不变；channel 的 instruction 动态列出实际绑定的 allowlist，并明确继承 SDK 中其他工具未绑定、不可调用。
- 清理：channel.dispose 现在 await scope.dispose；真实组合测试覆盖 PTC root 下的 `read` 调用（非假 port）。
