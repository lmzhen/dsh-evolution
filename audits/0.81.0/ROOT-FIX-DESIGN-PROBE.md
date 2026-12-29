# 0.81.0 长会话缺口根治设计与最小探针结果

- 日期：2026-12-29；状态：**根治设计已通过最小探针的前缀缓存测试（含图片、历史压缩、主会话切换模型场景）**；生产插件/平台修复尚未实施，仅完成设计与隔离 lab 探针验证。tag `v0.81.0` 未移动；生产 3080 Web 宿主未触碰（PID 18312）。
- 关联：缺口根因见 [LONG-SESSION-ROOT-CAUSE.md](LONG-SESSION-ROOT-CAUSE.md)；探针证据目录 `evidence/web-long/rootcause/probe/`。

## 1. 缺口 A（v4-pro 长会话 aux 首轮缓存失效）根治设计

### 1.1 设计不变量

**aux 请求必须是父最后一个请求的精确前缀扩展：`header.config`、`header.tools`、`header.toolHistory`、父 `messages` 全部保持原样；只允许在末尾追加一条 review user 指令。** 不向顶层 `tools` 追加、不新增 developer tool-addition、不扩展 `toolHistory`，从而不再依赖模型/路由的 `tool_update` 能力（`addition-only`、`in-history` 或 `leading-only` 均一视同仁）。

对应实现方向（待实施）：

1. `platform/review-request.ts`：aux 请求只做 `messages = [...prefix.messages, instructionMessage]`，`tools = prefix.header.tools`，`toolHistory = prefix.toolHistory`，删除 `tools = [...header.tools, ...additions]` 与 review developer/toolHistory 追加。
2. `domain/review/executor.ts` + prompts：review 写入继续只用父目录里已有的 allowlist 工具（`memory`、`skill_manage`、`skill_search`）；标准会话的父工具目录已包含这三个工具（生产 3f47 父 header tools=37，含三者，见 `evidence/web-long/rootcause/probe/production-parent-tools.txt`）。`review_done` 改为**文本完成协议**：指令要求模型所有编辑完成后，在最终 assistant 文本中给出结构化报告（`{summary,memoryChanged,skillsChanged,unresolved}` 的 JSON 对象）；executor 在 `finish.stop` 时解析该文本并结束，解析失败则追加一次更正指令（仍在同一有效缓存前缀之后），保留 maxRounds/maxToolCalls/timeout 与执行 allowlist。`review_wait` 不再作为新增工具提供；锁冲突场景由指令要求重读重试或在报告中记 unresolved。
3. `rows/review.ts` / `platform/review-aux.ts`：不再注入 `REVIEW_ADDITION_TOOLS`；`createReviewPorts` 的 additions 参数与相关能力判断删除/简化。
4. `domain/review/report.ts`：修正 `cacheMiss` 指标：以父最后请求的 prompt tokens/`cacheReadTokens` 为基线，记录首轮 `cacheReuseRatio = cacheReadTokens/(inputTokens+cacheReadTokens)`；首轮 `cacheReadTokens` 明显低于父最后请求（未达到父暖化前缀）时 `cacheMiss=true`，不再只判断 `cacheReadTokens === 0`。

**为什么是根治而非补丁**：不按模型名/能力分支做特判，也不移动 review 工具到父工具目录；从请求结构上恢复“父前缀 + 尾部指令”的唯一不变量，彻底消除 route capability 对 aux 缓存的影响，并移除 `tool_update` 投影差异这一整类故障面。写入能力仍由父已有工具承担，不改变 REVIEW 的 allowlist 权限边界。

### 1.2 最小探针插件与实验

- Lab：隔离 `DSH_HOME=D:\dsh\_lab\aux-probe\home`，profile `labweb`，provider `deepseek-official`（与 `deepseek-account` 共用同一 DeepSeek Messages adapter 和 `/models` 能力：v4-pro `tool_update=leading-only`；flash `tool_update=addition-only`），真实 API key 仅环境注入；lab host 端口 3091，实验后已停止。探针插件 `@probe/root-cause-probe`（源码 `evidence/web-long/rootcause/probe/probe-plugin-index.js`）监听 `session/event`，在带 `ROOTCAUSE-CACHE-PROBE` 标记的 completed `turn/end` 同步捕获 `requestHeader()/deriveMessages()/toolHistory()` 和父最后一次 `assistant/message` usage，然后直接 `ctx.llm.stream` 两个请求形状之一；不写回任何 Session 事件。
- 驱动 `drive-probe.mjs` 在同一会话连续发送两个带唯一长 filler（600 行、各约 26k/42k prompt tokens）的 `read hello.txt` 回合：
  - 回合 1：控制组旧形状（顶层 tools 33+2、developer tool-addition、扩展 toolHistory），记录父 last usage 与 aux usage；
  - 回合 2：候选方案（父 messages/tools/toolHistory 原样，仅追加一条 user 指令）。
- 通过判据：候选 aux 首轮 `cacheReadTokens ≥ 父最后请求 cacheReadTokens`，且 `inputTokens` 仅包含父最终 assistant 输出与 review 指令的少量增量（不是父消息重算）。

**实测结果（真实 `deepseek-v4-pro`，leading-only）**

| 请求 | 父最后请求 input/cacheRead | aux tools | aux inputTokens | aux cacheReadTokens | 结果 |
|---|---|---:|---:|---:|---|
| 旧形状（control） | 152 / **26,624** | 35 | 8,338 | **18,688**（只复用部分前缀） | **FAIL** |
| 候选（父前缀不变 + 指令） | 67 / **42,496** | 33 | **105** | **42,496**（完整复用父前缀） | **PASS** |

**实测结果（真实 `deepseek-flash`，addition-only）**

| 请求 | 父最后请求 input/cacheRead | aux tools | aux inputTokens | aux cacheReadTokens | 结果 |
|---|---|---:|---:|---:|---|
| 旧形状（control） | 208 / **26,496** | 35 | 338 | **26,624** | PASS（该路由 deferred toolHistory 旧机制本身可命中） |
| 候选（父前缀不变 + 指令） | 261 / **42,240** | 33 | **171** | **42,368**（完整复用父前缀） | **PASS** |

- 候选方案在两条不同能力路由上都通过缓存测试：v4-pro 首轮 `cacheRead/总 prompt = 42,496 / 42,601 ≈ 99.75%`，flash 为 `42,368 / 42,539 ≈ 99.60%`；同时旧方案在 v4-pro 上复现了缺口（`18,688 / 27,026 ≈ 69.1%`，input 8,338 重算）。
- 本实验验证的是请求形状与前缀缓存；文本完成协议与生产插件改动的功能回归（review_done 文本解析、memory/skill 写入、审批/白名单/重试/配额）尚需在实施阶段补测试与真实端到端验证。
- 说明：lab profile 未安装 evolution 插件，故探针父工具数为 33；生产 Web 的标准会话父工具含 `memory`/`skill_manage`/`skill_search`（3f47 证据为 37 工具），因此候选方案仍可使用现有 allowlist 工具完成写入。

### 1.3 图片与历史压缩场景验证
为确认候选方案不只在纯文本/无压缩前缀上成立，追加了两组真实模型探针（`drive-media-compaction.mjs`，证据 `flash-image-compaction-summary.json`、`v4pro-compaction-summary.json`）：
- **图片 + 历史压缩（真实 `deepseek-flash`，唯一支持图片输入的账户路由）**：turn 1 长上下文完成后 idle 执行 `/compact`（`Compacted 7 history items (~25,402 tokens)`，`compaction/summary shadowedRange 8-22`，`user/message surfaceOp replace` seq 29；下一父请求 `request/header seq40 reason:'series'`、model `deepseek-flash`、tools 33）。压缩后再发带 1 个真实图片附件 + 标记的第二回合（`user/message seq37 append imageBlocks=1`）。父最后请求 `inputTokens=194/cacheReadTokens=53,632`；候选 aux `inputTokens=232/cacheReadTokens=53,632`（tools 33→33），**完整复用压缩后且含图片的父前缀，PASS**。
- **历史压缩（真实 `deepseek-v4-pro`，leading-only）**：同样 turn 1 后 `/compact`（`Compacted 7 history items (~25,391 tokens)`，shadowedRange 8-22，`request/header seq40 reason:'series'` model `deepseek-v4-pro` tools 33），压缩后纯文本第二回合并发候选 aux：父 `inputTokens=107/cacheReadTokens=53,632`；候选 `inputTokens=145/cacheReadTokens=53,632`（tools 33→33），**PASS**。
- 代码层解释：压缩后 `session.deriveMessages()` 返回折叠后的 checkpoint + 未 shadow 消息；`session.requestHeader()` 是 `reason:'series'` 的新 header；`session.toolHistory()` 是新 series。候选 aux 原样复用这三个快照，不再做 tools/developer 追加，因此压缩不会引入额外差异。图片方面，候选复用同一批图片块与附件引用；`prepareImages` 对同一附件做确定性准备（同 Files id 或同内联字节），探针证实带图片前缀同样命中；前提是附件对象已被正确复制（见 §2.1）。
- 模态边界：`deepseek-v4-pro` 的 `/models` 声明 `input_modalities:["text"]`。新提交图片 prompt 会被 session-controller 的模态校验拒绝（`commands.ts:382-391`）；历史中的图片在 text-only 模型的请求里由 `LlmRuntime` 的 `projectImagesForTextModel` 投影为文本（`llm/src/index.ts:1110-1114`），因此带历史图片切到 v4-pro 仍可运行但不具备视觉输入。历史压缩本身对 leading-only 路由已验证成立；idle `/compact` 发生在回合结束后不改已冻结前缀，历史压缩发生在本回合之前时由本实验直接覆盖。
- **主会话切换模型场景（真实 lab，同一会话多次 selectModel）**：默认 `deepseek-flash` 会话完成长历史 `/compact`（`Compacted 7 history items (~25,633 tokens)`，shadowedRange 8-22、surface replace seq29）后：
  1. `session/selectModel` 切到 `deepseek-v4-pro`，发标记回合（`request/header seq42 reason:'change'`、model v4-pro、tools 33）。父 `inputTokens=160/cacheReadTokens=53,632`；候选 aux `inputTokens=70/cacheReadTokens=53,760`（tools 33→33）→ **PASS**。
  2. 再 `selectModel` 切回 `deepseek-flash`，发带 1 图片的标记回合（`request/header seq63 reason:'change'`、model flash、tools 33；`user/message seq61 imageBlocks=1`）。父 `inputTokens=240/cacheReadTokens=69,120`；候选 aux `inputTokens=150/cacheReadTokens=69,248`（tools 33→33）→ **PASS**；其中包含前一个 v4-pro 回合的 assistant 历史。
  3. 再切到 `deepseek-v4-pro`，发文本标记回合（历史里保留着上一步图片，text-only 模型由平台投影图片为文本）。父 `inputTokens=100/cacheReadTokens=78,848`；候选 aux `inputTokens=138/cacheReadTokens=78,848`（tools 33→33）→ **PASS**。
- 代码链：`session/selectModel`（`session-controller/src/commands.ts:178-206`）仅切换 Session 选择；下一 step 的 `compaction-basic` `switchedHeader`（`compaction-basic/src/index.ts:64-72,192-216`）检测 provider/model 变化后，仅当新路由压力超过阈值才触发模型切换压缩（`compactPressure`），否则直接使用新路由；上下文压力失败会以 `MODEL_SWITCH_COMPACTION_FAILED` 保留旧路由。新路由请求写入 `request/header reason:'change'`（`agent.ts:687-692`），旧模型的缓存不再服务新路由，但**父回合已经用新路由暖化了当前前缀**；候选 aux 取同一 `requestHeader()`/`deriveMessages()`/`toolHistory()`，不追加任何工具更新，因此与当前路由/模型切换次数无关。旧模型产生的 assistant replayState 在不匹配当前模型时由 `readReplay` 一致降级（`replay.ts:48-63`），父与 aux 的序列化结果相同；探针 2/3 已验证。

## 2. 缺口 B（缺附件导致 TRANSPORT）根治设计

### 2.1 跨 home 会话复制：把附件对象纳入会话传输

根因是复制只带了 `session.v4.jsonl.zstd`，遗漏 `attachments/v1/objects`。根治方案是将会话复制定义为 **日志 + 所有被引用附件对象** 的一致快照：

1. 解析会话（扫描全部事件中带 `attachmentId` 的引用，而不只看当前 surface，额外保留被 shadow 历史引用也可），得到内容寻址对象集合；
2. 从源 home `attachments/v1/objects/<2hex>/<hash>` 复制到目标 home 相同相对路径，复制后校验文件 SHA256 等于 `<hash>`；
3. 输出 manifest（对象数、复制/已存在/缺失/哈希不符）；任何缺失或哈希不符必须在启动会话前拒绝并明确报错，不允许带残缺附件启动。

Lab 验证（`evidence/web-long/rootcause/probe/transfer-attachments.mjs`、`attachment-transfer-manifest.json`）：源桌面 home 复制到隔离目标 `D:\dsh\_lab\rootcause-probe\transfer-test\home`：

- eaf0：引用附件对象 23 个，复制 23，缺失 0，哈希不符 0；
- 54f3：全部事件引用对象 90 个（模型可见唯一图片引用 36；其余为更早/其他事件引用），复制 90，缺失 0，哈希不符 0；
- 3f47：读取的是当前桌面源（包含测试后用户追加的 turn，引用对象 2 个），复制 2，缺失 0，哈希不符 0；长会话测试快照本身为 0 个图片引用。

这说明根因 B 的前置条件已被修复：按引用拷贝后 `prepareImages` 读取的每个模型可见图片对象都存在且内容散列正确；不需要修改会话内容或丢弃历史图片。生产 Web home 当前未补拷这批附件（本轮未改生产数据）；实际重新跑 eaf0/54f3 长会话需先应用此传输方案或补齐附件。

### 2.2 平台错误分类与重试：不要让附件缺失变成可重试 TRANSPORT

配套根治（平台 `llm-deepseek` 层，待实施）：

1. 收窄 `adapter.ts:88-96` 的兜底：`prepareImages` 抛出的 `AttachmentError` 不应进入“非 LlmError 一律 `TRANSPORT`”的 catch；在准备阶段显式捕获并转成明确、非默认重试的错误（例如保留 `ATTACHMENT_NOT_FOUND` 细分，映射为 `INVALID_REQUEST` 或新增 typed 非重试码），消息中带出附件缺失原因，并保留 `cause`。
2. `llm-retry` 默认重试码仅包含瞬时错误；附件缺失这种确定性失败不重试。会话 `turn/end` 错误应可诊断到 `ATTACHMENT_NOT_FOUND`/附件 id（当前 cause 在进入 Session 前丢失）。
3. 若导入/恢复时发现附件缺失，应在构造模型请求前由预检直接给出可操作错误，而不是进入模型 adapter。

本部分是平台/导入工具的设计，未在本轮修改平台代码；Lab 只验证了传输方案的完整性前置条件。

## 3. 证据索引

- `evidence/web-long/rootcause/probe/probe-plugin-index.js`、`probe-plugin-package.json`：最小探针插件源码；
- `evidence/web-long/rootcause/probe/drive-probe.mjs`：lab 驱动；
- `evidence/web-long/rootcause/probe/v4pro-summary.json`、`flash-summary.json`、`flash-results.jsonl`、`flash-probe.log`：两组真实模型纯文本对照结果（v4pro 驱动摘要保存了父/旧/候选 usage；flash 另有逐条结果日志）；
- `evidence/web-long/rootcause/probe/flash-image-compaction-summary.json`、`v4pro-compaction-summary.json`、`drive-media-compaction.mjs`、`v4pro-compaction-results.jsonl`、`v4pro-compaction-probe.log`：图片+历史压缩（flash）与历史压缩（v4-pro）补充探针结果；
- `evidence/web-long/rootcause/probe/model-switch-summary.json`、`model-switch-image-to-pro-summary.json`、`drive-model-switch.mjs`、`drive-switch-image-to-pro.mjs`、`model-switch-results.jsonl`、`model-switch-probe.log`：主会话 flash→v4-pro→flash（带图片）→v4-pro（带图片历史投影）切换探针结果；
- `evidence/web-long/rootcause/probe/labprofile-cordis.patch.yml`：lab 配置（v4pro 运行时仅将 default model 改为 deepseek-v4-pro，之后切回 flash 跑第二组）；
- `evidence/web-long/rootcause/probe/production-parent-tools.txt`：生产 3f47 父工具包含 allowlist 三工具；
- `evidence/web-long/rootcause/probe/transfer-attachments.mjs`、`attachment-transfer-manifest.json`：附件传输与哈希校验结果。

## 4. 未实施与下一步

- 本轮未改插件/平台代码，未发新包；根因与探针证据已提交 post-tag 文档。
- 待批准后实施顺序：①review-request/executor 的 prefix-invariant + 文本完成协议；②report cacheMiss 修正；③跨 home 复制工具与附件完整性校验；④平台 `prepareImages`/adapter 错误分类与 retry 边界修复；⑤补 unit/真实长会话回归并重新做 `3f47`（及补齐附件后的 eaf0/54f3）真机验证。
