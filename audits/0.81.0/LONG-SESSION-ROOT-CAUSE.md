# 0.81.0 长会话跨端测试能力缺口根因报告（代码层）

- 日期：2026-12-29；范围：post-tag 长会话复制测试（`RELEASE-EVIDENCE.md` §2c）暴露的两条缺口；平台：DSH `0.4.0-rc.1`（源码 `D:\dsh\_lab\dsh-040-rc1-source`，应用源码副本 `D:\dsh\_lab\platform-probe\deepseek-src`），插件：`@lmzhen/dsh-evolution@0.81.0`。
- **结论**：
  1. **长会话 aux 首轮未复用父前缀缓存**：不是缓存服务异常，而是 `deepseek-account/deepseek-v4-pro` 在模型目录中声明 `tool_update: leading-only`（同时 `system_prompt_update: leading-only`），被目录解析剥成 `toolUpdate=undefined`；平台 `projectToolUpdates` 走无工具更新能力分支，剥离 developer tool-addition 消息并把顶层 `tools` 原样发送；`buildAuxRequest` 又把 `review_wait`/`review_done` 直接加到顶层 `tools`，使 aux 请求在消息前缀之前就变成 39 个立即工具（父为 37 个），provider 的提示缓存前缀在 tools 段分叉，整段父消息缓存失效。最小真机 A/B：同消息仅 tools 37→39，`cacheReadTokens` 从 47,488 掉到 2,560。
  2. **`eaf0`/`54f3` 父请求 `TRANSPORT`**：不是上下文太长、也不是超时。复制时只复制了 `session.v4.jsonl.zstd`，没有复制桌面 `attachments/v1/objects`；这两个会话在模型可见历史里分别含 24 / 43 个图片块（去重后 23 / 36 个图片对象），在 Web home 中缺失率为 23/23、36/36，而桌面全部存在。`prepareImages` 在 `fetch` 之前读取缺失附件，抛出 `AttachmentError(ATTACHMENT_NOT_FOUND)`（非 `LlmError`）；`llm-deepseek` 适配器把任何非 `LlmError` 统一包装为 `TRANSPORT`，`llm-retry` 默认对 `TRANSPORT` 重试 5 次，确定性缺文件被重复重试。`3f47` 无图片，故成功。单次模型尝试约 6–15ms 即失败，整个回合约 16.7–17.6s（主要是退避）；此前报告的 ~307s 是测试脚本轮询等待，不是超时。
- **修复状态**：本报告只做代码层归因与证据固化，未修改插件/平台代码，未发包；tag `v0.81.0` 未移动。**根治设计与最小探针**见 [ROOT-FIX-DESIGN-PROBE.md](ROOT-FIX-DESIGN-PROBE.md)：候选“父前缀不变 + 尾部指令”已在真实 `deepseek-v4-pro` 与 `deepseek-flash` 上通过前缀缓存测试（v4-pro 父 `cacheRead=42,496` → 候选 aux `42,496/input=105`；flash 父 `42,240` → 候选 `42,368/input=171`）；附件拷贝方案已通过 23/90/2 个引用对象的 SHA256 完整性校验。生产修复尚未实施。

## 1. 缺口 A：长会话 aux 首轮缓存未复用

### 1.1 现象与请求差异

成功样本 `session-3f47121a-f330-43ff-8b1b-22d74eafef0b`（111 turns、1 次 compaction、`deepseek-account/deepseek-v4-pro`、reasoningEffort=max）：

- 父回合 112 最后一次请求：`inputTokens=87` / `cacheReadTokens=103,296`（已暖化约 103k 前缀）。
- 回合结束 aux `run_faa22b982e894370` 首轮：`inputTokens=98,390` / `cacheReadTokens=6,144`（约 104.5k prompt 仅约 5.9% 命中），后续轮次才命中 108k–114k。
- 回合 113 重复同样现象：父最后请求 `cacheRead=104,320`，aux 首轮 `inputTokens=99,309` / `cacheRead=6,272`。

用平台同一套函数从会话日志重建父请求与 aux 首轮请求（`evidence/web-long/rootcause/reconstruct.mjs`，结果 `reconstruct-sessions.txt`）：

| 项目 | 父请求（cutoff seq 1888，header seq 1883） | aux 首轮（turn/end seq 1894 + review 追加） |
|---|---|---|
| model / stream / max_tokens / thinking / output_config / system | 相同 | 相同 |
| wire messages 数 | 8 | 10（前 8 条逐字节相同；只追加父最终 assistant + review user 指令） |
| 顶层 tools 数 | **37** | **39**（前 37 个相同；追加 `review_wait`、`review_done`，`defer_loading=false`） |
| projected messages | 16（已剥离 developer 更新） | 18（同样剥离 review developer；只多父最终 assistant + 指令） |
| 逐字段 diff | — | 非 messages/tools 字段 diff 为空；消息前缀 diff 为空；工具前 37 个 diff 为空 |

即：父与 aux 在 **顶层 tools 数组** 上就出现了 37→39 的差异，附加的两个工具是立即工具而非 deferred；这是父消息前缀之前的前缀变化。

### 1.2 代码链

1. 账户 `/models` 列表（`GET https://api.deepseek.com/models`，实际模型能力见 `evidence/web-long/rootcause/model-capabilities.txt`）：
   - `deepseek-flash`: `api_capabilities.anthropic_messages = { system_prompt_update: "in-history", tool_update: "addition-only" }`
   - `deepseek-v4-pro`: `{ system_prompt_update: "leading-only", tool_update: "leading-only" }`
2. `packages/llm/llm-deepseek/src/listing.ts:172-198` 解析能力：`tool_update` 非 `in-history`/`addition-only` 一律判为 `leading-only`（L194-196）；`packages/llm/llm-deepseek/src/listed-catalog.ts:59-72` 再把 `leading-only` 能力丢弃（L63-64、L70-71），所以 v4-pro 路由最终 `preparedCall.toolUpdate` 为 `undefined`，`systemPromptUpdate` 也为空。会话日志的 `request/context` 也印证：`3f47` 的 v4-pro 上下文只有 `{provider,model,contextWindow}`；flash 会话含 `"systemPromptUpdate":"in-history"`。
3. 平台请求投影 `packages/llm/llm/src/index.ts:1116-1126` 调用 `projectToolUpdates(messages, tools, modelInfo.toolUpdate, toolHistory)`。`packages/llm/llm/src/content.ts:377-384` 在 `toolUpdate === undefined`（leading-only/不支持更新）时直接：
   - `messages: withoutDeveloperMessages(messages)`（剥离所有 developer tool-addition/removal 消息）；
   - `tools: immediateTools`（去掉 deferLoading，原样发送传入的顶层 tools）。
4. 插件请求构造 `packages/evolution/src/platform/review-request.ts:92-124`：
   - L102 把 review developer tool-addition 追加到 messages；
   - **L110 `tools = [...prefix.header.tools, ...additions]`** 把 `review_wait`/`review_done` 加到顶层 tools；
   - L112-115 扩展 `toolHistory`。
   在 `toolUpdate=undefined` 的 v4-pro 路由上，developer 消息与 toolHistory 更新会被平台剥离/忽略，只有 L110 的顶层 tools 追加留在最终请求里 → 父 37、aux 39 个立即工具。
5. 真机隔离 A/B（`cache-tools-ab.mjs` / `cache-tools-ab.txt`，样本为 `deepseek-v4-pro`、拼接的 1,600 行合成提示、使用 3f47 头部的真实 37 个工具 schema；非用户数据）：

| 请求 | tools | prompt tokens（input+cacheRead） | cacheReadTokens | 未命中 inputTokens |
|---|---:|---:|---:|---:|
| R1 首次 tools=37 | 37 | 47,496 | 0 | 47,496 |
| R2 同 R1 | 37 | 47,496 | **47,488** | 8 |
| R3 同消息、追加 2 个立即工具 | 39 | 47,708 | **2,560** | 45,148 |
| R4 同 R3 再发 | 39 | 47,708 | **47,616** | 92 |

R3 与实测长会话 aux 首轮的命中比例一致（约 5%–6%）：不是因为缓存服务冷，而是顶层 tools 追加改变了请求前缀，使父消息缓存不可复用；同 tools 再发即可重新命中（R4）。这也解释了为什么 `deepseek-flash` 的短会话测试没暴露：flash 声明 `addition-only`，追加的 review 工具经 toolHistory 投影为 deferred 声明（探针 3 C 在 flash 上近全量命中，而未带 history 的 D 命中下降）；3f47 用的是 `deepseek-v4-pro` leading-only 路由，且长会话消息前缀占比大，损失才明显。

### 1.3 观测性缺陷

`packages/evolution/src/domain/review/report.ts:124` 的 `cacheMiss` 只在 `trace[0].inputTokens > 0 && trace[0].cacheReadTokens === 0` 时为 true；首轮有 6,144 个 token 命中就记为 false，掩盖了约 94% 的未命中。该字段不能作为“父前缀复用”的判据。

### 1.4 归因结论与未实施修复方向

- 根因是 **插件请求构造对 `toolUpdate` 能力的假设与 v4-pro 路由能力不匹配**：0.81.0 的冻结前缀实现依赖 developer tool-addition + `toolHistory` 把新增工具带入模型，但 v4-pro 的 `tool_update: leading-only` 让平台丢弃这套机制，只留下会改变顶层 tools 的 L110 追加，于是缓存前缀被破坏；不是 review 工具本身或 provider 缓存偶发失效。
- 未实施的可选方向：在 leading-only 路由上不要用“追加顶层 tools”注入 review 工具（例如把 review 工具预置进父工具目录以保持父/aux tools 一致，或在 leading-only 路由上改用不改 tools 的复核方式/显式接受一次冷启动并在报告中如实标为 cache miss）；同时修正 `cacheMiss` 判定以反映未命中比例。修复涉及工具目录设计，需单独决策，不在本报告范围直接改代码。

## 2. 缺口 B：`eaf0`/`54f3` 父请求 `TRANSPORT`

### 2.1 实际耗时与重试

从两个失败会话的新增事件（`evidence/web-long/resumed-session-event-details.json`）：

- `eaf0` turn 39：turn 总时长 **17,590 ms**；5 次退避合计 15,181 ms；5 次重试的实际模型尝试每次约 **11–15 ms** 即失败（首轮从 turn 开始到失败约 2.3s，含 turn 准备）。
- `54f3` turn 13：turn 总时长 **16,664 ms**；5 次退避合计 15,337 ms；5 次重试每次约 **6–9 ms** 即失败。
- 两次均为 5 次 `llm/retry`/`assistant/attempt` 后 `turn/end error {message:"DeepSeek Messages transport failed", code:"TRANSPORT"}`；`reviewRunDelta=0`。
- `llm-deepseek` 的 `streamIdleTimeoutMs` 默认 300,000ms（`packages/llm/llm-deepseek/src/README.md` / `defaults.ts`），且尝试在毫秒级失败，显然不是空闲超时；之前驱动返回的 ~307s 是脚本轮询等待而非回合耗时。

### 2.2 代码链与缺失对象

1. 会话复制只写入了 `session.v4.jsonl.zstd`，未复制 `DSH_HOME/attachments/v1/objects`（`evidence/web-long/copy-hashes.txt` 只覆盖 session 文件）。
2. 复制后的模型可见历史（经 `surfaceOp` 折叠与 `projectOffloadedImages` 后）仍包含图片引用：
   - `eaf0`：24 个 image block、23 个唯一 `sha256:` 引用；Web 附件对象库存在 **0/23**，桌面存在 **23/23**。
   - `54f3`：43 个 image block、36 个唯一引用；Web 存在 **0/36**，桌面存在 **36/36**。
   - `3f47`：0 个 image block/引用。
   - Web home `attachments/v1/objects` 共 3 个对象，桌面 2,109 个；上述引用在 Web 全部缺失（`evidence/web-long/rootcause/attachment-existence.txt`）。
3. `packages/llm/llm-deepseek/src/adapter.ts:111-113` 在解析凭据、发出 `fetch`（L162）之前先执行 `prepareImages(...)`；`packages/llm/llm-deepseek/src/images.ts:44-64` 中 `projectOffloadedImages` → `uniqueRequestImageRefs` 得到引用，L59-61 逐个调用 `attachments.readImageRequest(ref, ..., signal)`。
4. `packages/attachment/attachment-local/src/index.ts:273-279` 的 `readImageRequest` 进入本地 store；`packages/attachment/attachment-local/src/store.ts:430-446` 的 `readImageFile` 在文件 ENOENT 时抛出 `AttachmentError('Attachment object is missing.', 'ATTACHMENT_NOT_FOUND')`（L442）。`packages/attachment/attachment/src/error.ts:46` 的 `AttachmentError extends HarnessError`，**不是 `LlmError`**。
5. `packages/llm/llm-deepseek/src/adapter.ts:88-96` 的 `generate` 兜底：
   - 检查 idle watchdog → 不是；
   - 检查 `options.signal?.aborted` → 不是；
   - `if (!(error instanceof LlmError)) throw new LlmError('DeepSeek Messages transport failed', 'TRANSPORT', facts)`（L93）。于是缺附件被包装成 `TRANSPORT`，真正的 cause 只在内存中的 `facts.cause`，而会话错误事件只保留了外层 message/code，日志无法看到 `ATTACHMENT_NOT_FOUND`。
6. `packages/llm/llm/src/retry-policy.ts:15-26` 的默认重试策略把 `TRANSPORT` 列为可重试，`maxRetries=5`；`packages/llm/llm-retry/src/index.ts:215-240` 执行 5 次退避重试。附件缺失是确定性错误，每次重试都在同一 `prepareImages` 处失败，最终回合失败且不触发 aux。
7. Lab 复现 `evidence/web-long/rootcause/image-prepare-probe.mjs` 用缺附件 stub 调用 `prepareImages`：eaf0/54f3 均在第一次 `readImageRequest` 时抛出 `AttachmentError`，`code=ATTACHMENT_NOT_FOUND`，`isLlmError=false`；`AttachmentError instanceof LlmError === false`。这验证了错误分类链，不需要真实发网络请求。

### 2.3 归因结论与未实施修复方向

- 根因是 **跨端复制不完整：只复制会话日志，未复制会话引用的内容寻址附件对象**，导致 `prepareImages` 在请求前读取缺失图片而抛 `AttachmentError`；适配器的宽泛兜底把非 `LlmError`（包括附件/文件/序列化/网络错误）统一包装成 `TRANSPORT`，再被默认重试策略重复 5 次，掩盖了真正原因。与上下文长度、token 数、流空闲超时或账号网络故障无关；`3f47` 成功是因为它没有图片引用。
- 未实施的可选方向：跨 home 复制会话时同时复制被引用的 `attachments/v1/objects/<2hex>/<hash>` 对象（并校验引用完整性）；导入/恢复时可做附件存在性检查并明确报 `ATTACHMENT_NOT_FOUND`；`llm-deepseek` 不应把 `AttachmentError` 包装成可重试的 `TRANSPORT`，应保留或映射为明确、非可重试的失败类型，并让会话错误事件保留 cause/code。本轮未改任何插件或平台代码。

## 3. 证据与复现索引

- 根因证据目录：`audits/0.81.0/evidence/web-long/rootcause/`
  - `model-capabilities.txt`：`deepseek-flash` vs `deepseek-v4-pro` 的 `/models` 能力。
  - `reconstruct.mjs`、`reconstruct-sessions.txt`：从三个 Web 会话日志重建父/aux 请求，打印投影与 wire diff（3f47：父 tools=37 vs aux tools=39，前 8 条 wire messages 相同、前 37 个 tools 相同、其余字段相同）。
  - `cache-tools-ab.mjs`、`cache-tools-ab.txt`：同消息 tools 37→39 的真实 DeepSeek Messages A/B（cacheRead 47,488→2,560→再次发 tools39 47,616）。
  - `image-prepare-probe.mjs`、`image-prepare-probe.txt`：缺附件调用 `prepareImages` 抛 `AttachmentError`/`ATTACHMENT_NOT_FOUND`、非 `LlmError`。
  - `attachment-existence.txt`：eaf0/54f3/3f47 图片引用与 Web/desktop 附件存在性统计。
- 相关此前证据：`RELEASE-EVIDENCE.md` §2c、`evidence/web-long/`（长会话运行结果、会话事件、review 指标）、`COMPACTION-COMPATIBILITY.md` §5。
- 说明：`deepseek-flash` 的长会话 aux 缓存未获独立成功样本（两个 flash 长副本均在图片阶段失败，未进入 aux），本报告的缓存缺口根因针对实际出现缺口的 `deepseek-v4-pro` 路由；flash 路由的 `tool_update=addition-only` 与短会话探针 C/D 结果仅作为对照。
