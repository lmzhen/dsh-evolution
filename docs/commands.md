# 命令与路由

1.0 的用户入口有三类：`/evolution` 会话命令（25 个声明）、顶层 `/graph`、以及两条 HTTP exact 路由；`/skill-domain` 已按 DCR-12 退役。命令与路由共用同一套 op 层（`platform/routes.ts`），读写的校验、审批与错误码一致。

**结果与退出语义**：会话命令不是进程，没有数值退出码；结果分 `success` 与 `error` 两种文本。错误统一渲染为 `[CODE] {json params}`，随后可带一行提示（如 `/evolution` 帮助）；未知子命令/未知参数/缺值都是 `[BAD_REQUEST]`，不会静默忽略。`/evolution` 不带参数或输 `help` 打印 25 项帮助。`/evolution` 的声明在 all/host 两种形态都注册；`commands.enabled=false` 时整组命令操作面关闭。`migrate` CLI 才是进程，退出码为 `0` 成功、`1` 失败、`2` 用法错误（见 [migration.md](migration.md)）。

## `/evolution` 子命令（25 项）

| # | 声明（用法） | 作用 | 失败/不可用行为 |
|---|---|---|---|
| 1 | `merge <subcommand> [<args>]` | 转发给合并服务；子命令见下 | 结果文本或 `[CODE]`；未知子命令返回提示文本；服务缺失 `SERVICE_UNAVAILABLE` |
| 2 | `pending [--detail]` | 列出待批提案（`approval.pending`）；`--detail` 加 title/applicable/actions | 服务/读失败 `[CODE]` |
| 3 | `approve <id>` | 批准并应用一条待批提案（`approval.approve`） | `PROPOSAL_NOT_FOUND` / `PROPOSAL_NOT_PENDING` / `PROPOSAL_STALE` / `PROPOSAL_EXPIRED` / `PLAN_NOT_APPLICABLE` |
| 4 | `reject <id>` | 拒绝一条待批（`approval.reject`） | 同上；不执行计划 |
| 5 | `doctor [--json]` | 诊断报告；`--json` 输出完整 `DoctorReport` | 服务异常时 `SERVICE_UNAVAILABLE` |
| 6 | `curator run\|pause\|resume\|status\|report\|scope\|restore\|consolidate\|nominate <skills...>` | 整理器手动运行/暂停恢复/状态/报告/范围/恢复/合并；`nominate` 从 live 会话启动 `curator.nominate` Agency 子代理任务 | 动词非法 `BAD_REQUEST{allowed}`；`nominate` 缺技能或未在会话中 `BAD_REQUEST`/`SESSION_REQUIRED`；服务缺失 `SERVICE_UNAVAILABLE` |
| 7 | `mutations` | 最近 5 条技能变更记录 | 服务无 `mutations` 时 `NOT_IMPLEMENTED`；空则“没有变更记录。” |
| 8 | `skill restore <name>` | 从归档恢复技能（`skills.restore`，直接应用，不走审批） | `SKILL_NOT_FOUND` / `ARCHIVE_MISSING` / `PLAN_INVALID` |
| 9 | `skill history <name>` | 列内容与支持文件历史（`history.versions`，各最多 200 条） | `NOT_FOUND`（技能与历史都不存在） |
| 10 | `skill undo <name> [--to v<N>] [--unit <id>]` | 恢复技能正文/单元（`history.undo`） | `--to` 与 `--unit` 互斥（`BAD_REQUEST`）；版本格式错 `BAD_REQUEST`；`UNDO_UNAVAILABLE`/`STALE`/`PROTECTED`；可落待批（`pending`） |
| 11 | `skill pin <name>` | 固定技能（`skills.pin`） | 缺 name `BAD_REQUEST`；`SKILL_NOT_FOUND`/`PROTECTED` |
| 12 | `skill unpin <name>` | 取消固定（`skills.unpin`） | 同上 |
| 13 | `skills health` | 健康视图（`skillHealth.rows`；独立行缺席时回退运行时健康服务） | `SERVICE_UNAVAILABLE` |
| 14 | `skills refresh` | 显式同步外部技能/记忆根并失效缓存（`scope:all`，hash，15s） | 同步失败不抛业务错误，返回 imported/deleted/issues/rev 或 thrown `[CODE]` |
| 15 | `learn [request]` | 旧学习提示经 live agent inject 投递 | 无 live agent 会话 `SESSION_REQUIRED` |
| 16 | `review [memory\|skill\|combined] [--deep --skills <id,id>]` | 默认仍投递旧复核提示；`--deep --skills` 从 live 会话启动 `review.deep` Agency 子代理任务并输出结论文本 | 目标非法/`--deep` 配 `memory`/缺技能 `BAD_REQUEST`；无 live agent 会话 `SESSION_REQUIRED` |
| 17 | `maintain [--timeout=<ms> \| --facts]` | 维护扫描（`maintenance.run`，默认 mode=run；`--facts` 只做只读事实预览） | 多余参数 `BAD_REQUEST`；`--timeout` 非正整数 `BAD_REQUEST`；冷却/运行中/超时按服务结果；服务缺失 `SERVICE_UNAVAILABLE` |
| 18 | `maintain status [<id>]` | 维护运行状态 | 空为“没有维护运行记录。” |
| 19 | `maintain report [<id>]` | 维护报告 | 空为“没有找到维护报告。” |
| 20 | `maintain handoff [<id>]` | 生成 handoff 提示（`maintenance.handoff`，返回提示文本）；维护 run 结束时可注入 | 失败 `[CODE]` |
| 21 | `maintain cancel [<id>]` | 取消本进程拥有的维护运行 | `[CODE]` 或结果文本 |
| 22 | `params [--group <name>] [--json]` | 只读 99 参数视图 | 未知分组 `UNKNOWN_GROUP{group,groups}`；`--json` 输出 `{params}` |
| 23 | `offload <name> [--heading <heading>] [--dry-run]` | 旧治理子代理下放 | 已接确定性 restructure：要求 heading 或技能首个 H2；缺技能/无 H2 `BAD_REQUEST`；`--dry-run` 用 planRestructure 预演 |
| 24 | `condense <name> [--dry-run]` | 旧治理子代理压缩 | 已接平台 llm（curatorProvider/curatorModel）生成压缩稿；无 llm 端口 `NOT_IMPLEMENTED`；dry-run 只返回文本 |
| 25 | `replay` | 回放对比报告 | replay 服务/分析器关闭时 `SERVICE_UNAVAILABLE`；无计划时输出说明文本 |
解析细节：

- 命令名小写化；位置参数与 `--flag` 可混排；值型 flag 支持 `--to=v3`、`--to v3`；未知 flag、布尔 flag 带 `=` 值、缺值分别得到 `BAD_REQUEST`（`reason` 为 `unknown-flag`/`missing-value`）或缺失位置参数时的 `unknown-subcommand`。
- 双引号可把一段文本合成一个 token（旧 `restructure` 标题形式保留）；路径/文本中的引号不保留。
- 声明中 `skill pin`/`skill unpin` 的 `<name>` 在表里标可选，但实现要求非空：缺 name 返回 `[BAD_REQUEST] {command:'skill pin', field:'name', reason:'required'}`。
- `approve`/`reject` 的 `<id>` 在解析层是位置参数：`/evolution approve`（缺 id）实测返回 `BAD_REQUEST {command:'/evolution', reason:'unknown-subcommand', name:'approve'}`（不是 op 层缺字段错误）；带 id 的 `/evolution approve <id>`/`/evolution reject <id>` 正常进入 op 层。
- 深度复核/整理提名/合并作者是真实子代理任务：0.4 起结果由子代理调用内部 `evolution_job_submit` 工具提交（schema 与旧输出字段相同），成功后命令文本、run 记录、提案与错误码保持旧口径；详见 [features.md](features.md#agency-任务交付0800dsh-04)。

### `merge` 子命令

`/evolution merge` 把整行转发给 `MergeService.run`；子命令：`scan | candidates | pair | pending | approve | reject | cancel | discard | undo | status | report | doctor | runs | skipped | resume | reconcile`，`help` 也接受。当前行为与限制见 [features.md](features.md#合并)，要点：

- `scan`/`candidates`：确定性预筛，输出候选对、评分、理由与计数。
- `pair <a> <b>`：需要会话上下文；平台 subagent 可用时经 live-session `merge.author` Agency 子代理任务生成合并稿并强制落待批 Proposal，无平台 subagent/会话返回 `NEEDS_LIVE_SESSION`；不写旧 pair 账本。
- `approve`/`reject <rowId>`：需要会话上下文；对 `pending` 合并 Proposal 做决定；缺会话返回 `SESSION_REQUIRED` 说明。
- `undo --run <runId|txId>`（或 `--tx`）：按事务撤销合并；缺 `--run` 返回用法；失败给 `[CODE]` 原因。
- `cancel [<rowId>]`/`discard <rowId>`/`resume --clear <rowId>`：取消/丢弃待批合并计划。
- `runs`/`skipped`/`reconcile`/`resume`（不带 `--clear`）：1.0 无 pair 账本/unit journal，返回说明文本；`report` 指向 tx 与 merge history。

## `/graph`

注册条件：`review.analyzers.learningGraph.enabled` 不为 false 且图服务可用（默认开）；否则命令不注册，直接调用会得到 `SERVICE_UNAVAILABLE`。

| 用法 | 行为 |
|---|---|
| `/graph` | 打印技能/记忆节点与关系目录（读自 DB，不持久化图） |
| `/graph detail <nodeId>` | 节点详情；`disabled`/`unreadable` → `SERVICE_UNAVAILABLE`，`invalid-id` → `BAD_REQUEST`，`not-found` → `NOT_FOUND` |
| `/graph edit <nodeId> <text...>` | 技能：生成 `update` 计划；记忆：按快照校验索引后 `replace`。需会话上下文，否则 `SESSION_REQUIRED` |
| `/graph delete <nodeId>` | 技能：归档（可用 `skill restore` 恢复）；记忆：移除条目。需会话上下文 |

技能节点 id 是技能名；记忆节点 id 是 `memory:<source>:<index>:<snapshot>`，快照与当前索引不一致返回 `STALE{reason:'memory-index'}`。写操作经过威胁/预算/保护与审批门（审批开启时待批，否则直接应用并返回 rev）。技能 `edit` 的文本必须是**完整 SKILL.md**（含 frontmatter；仅正文片段会被 `SKILL_INVALID` 拒绝）；记忆 edit/delete 需先 `detail` 拿快照。

## `/skill-domain`

`/skill-domain` 已按 DCR-12 退役，不再注册；`skill-search.mode` 仅保留检索开关，domain-map/发现域没有运行时消费者。

## 模型白名单（0.79.0）

白名单开启后，`curator run|report` 若负责挑选/改写的模型不在名单内，输出为：跳过原因（含是否可加入白名单）一行，加上确定性规则计数一行（“不靠模型的规则已照常运行（过期 …、归档 …、待批 …、合并 …、失败 …）。”）；报告里 `llm.status=skipped`、`llm.code=MODEL_WHITELIST`、`reason` 与 `route` 可查。`condense` 同样跳过改写并给出原因。`/evolution review` 与自动复核在名单外/未知路由/读取或配置失败时不调用模型。开关与名单在设置页「能力进化」→「会话回顾」卡底部的「白名单模式」子节配置；关闭后旧命令行为不变。

## 两条 exact 路由

平台 `connection.fetch` 只接受 exact route。1.0 注册且只注册两条，均为 `POST`：

| 路径 | 用途 |
|---|---|
| `/api/evolution/v1/query` | 只读查询（20 个 op） |
| `/api/evolution/v1/command` | 写与决策（18 个 op） |

**请求/响应**：

```json
// 请求
{ "op": "skills.detail", "params": { "name": "release-gate" } }
// 成功
{ "ok": true, "rev": 12, "data": { } }
// 失败（op 级错误仍返回 HTTP 200）
{ "ok": false, "error": { "code": "NOT_FOUND", "params": { "skillId": "release-gate" } } }
```

- 路径错误 `404 NOT_FOUND{path}`；方法非 POST：平台 exact-fetch 只注册 POST，真实宿主上非 POST 请求由平台层返回 `404` plain `not found`（`routes.ts` 自身保留 `405 METHOD_NOT_ALLOWED{method}`+`allow: POST` 分支，但真实宿主未到达；见 [errors.md](errors.md)）；响应 `content-type: application/json; charset=utf-8`、`cache-control: no-store`。
- 请求体上限 **64 KiB**（`API_LIMITS.maxBodyBytes`）：`content-length` 预检 + 流式累计，超限 `413 PAYLOAD_TOO_LARGE{limit}`；非 JSON/形状错 `400 BAD_REQUEST`（`reason: body-missing|body-read-failed|json-invalid|body-shape`；`op` 缺失 `field: op, reason: required`；`params` 非对象 `field: params, reason: object-required`）。
- 请求 `Content-Type` 不作强制校验（同源信任；`text/plain` + JSON body 仍进入 op 分发，G8-9 记录）；响应固定 `application/json; charset=utf-8`。
- `op` 未知：查询 `UNKNOWN_OP`、命令 `UNKNOWN_OP`（`params:{op}`）；HTTP 状态仍为 200。
- 成功响应里的 `rev` 是响应时的 home revision，客户端用它做缓存/刷新键；读失败时 `rev` 取不到为 0。
- 平台在 handler 之前做 Host/Origin/凭据/owner 准入（非 owner 403、未知路径/错方法在平台层拒绝）；handler 只拿 `Request`，不拿 session/peer；家族在参数层校验具体 skill 名/ID，不提供跨用户作用域。
- 更新 op（`command`）不传 actor/session；操作者固定为 `{type:'user'}`（`approval.approve/reject/cancel` 在服务层还有操作员守卫：只接受 `user`/`system`，模型 actor 返回 `PLAN_INVALID{reason:'approval-actor-not-operator'}`）。`maintain`/`merge` 的会话相关操作由命令层传入会话上下文，路由层不伪造。

**20 个 query op**（`QUERY_OPS`）与参数/返回要点：

| op | 参数 | 返回/说明 |
|---|---|---|
| `overview` | — | `{skills, memoryEntries, pendingApprovals, mergePending, healthWarn, reviewFindings}`；承载旧 D12 `skill-history/stats`（等价，旧 usage/feedback 全量聚合未含） |
| `skills.detail` | `name` | 技能详情、正文预览（最多 20,000 字素）、支撑文件、最近 50 条内容+支持版本、usage 状态/归档时间；缺 `NOT_FOUND` |
| `memory.view` | `kind: memory\|user` | 条目（index/text/chars）、chars/tokens/limit/tokenLimit、state |
| `params.view` | `group?` | 99 条参数视图；未知 group `UNKNOWN_GROUP` |
| `doctor.view` | — | `DoctorReport`（schemaVersion 2 诊断 + home + services + diagnostics） |
| `diagnostics.view` | — | `{schemaVersion:2, generatedAt, facts, runtime}` |
| `history.skills` | — | 有历史的技能行（名称、版本数、protectedBy/pinned 等） |
| `history.versions` | `name` | 内容/支持版本行（各最多 200）；技能与历史都不存在 `NOT_FOUND` |
| `history.diff` | `name, v, against?` | 与上一版或 `against` 的公共首尾裁剪 diff（非最小编辑脚本；最多 40 行/20,000 字符，`truncated`）；缺 `v` `BAD_REQUEST`；目标不存在 `NOT_FOUND` |
| `history.body` | `name, v?` | 某版本正文预览（默认最新），grapheme 截断到 20,000；`NOT_FOUND` |
| `approval.pending` | `status?`（pending/executing/all，默认 pending） | 待批行 `ApprovalRow[]`。默认 `pending` 只返回未到期且仍可决定的 pending 行；`all` 还包含 TTL 已到期的 pending 行（`expired:true`，仅 `reject/cancel`）和已 stale 的行（`status:'stale'`，仅 UI restage/preview）；合并后按 `createdAt` 倒序、最多 500 行；`executing` 恒空（无 executing 状态） |
| `approval.preview` | `id` | `{available:true, files: FileDiff[], truncated, totalFiles}`（最多 50 文件、单段 20,000 字素）或 `{available:false, reason, code?}`；不存在 `NOT_FOUND` |
| `merge.view` | — | 合并视图：pending/expired 队列、计数、active/last（1.0 无 run 账本时为 null/空）、startCommands |
| `merge.rows` | `queue?`（verify/pending/fuse/skipped）、`expired?`、`cursor?`、`limit?`（1–200） | 合并队列行 |
| `merge.body` | `id, name, side: a\|b\|live\|archive` | 合并 A/B/目标/归档正文；缺失体 `NOT_FOUND{reason:'merge-body-not-found'}` |
| `merge.history` | — | 历史合并/归档记录 |
| `review.view` | — | `{feedback: FeedbackView[], view}`：反馈聚合 + 复核视图（settings/state/findings/quality/warnings） |
| `curator.view` | — | `{status, suppressed}` |
| `maintenance.view` | — | `{status, report, facts, reachability}` |
| `skillHealth.rows` | `limit?`（1–200，默认 200） | `{rows, truncated, readAt, scan:{status:'complete'}}`；独立行缺席时回退运行时健康服务 |

**17 个 command op**（`COMMAND_OPS`）：

| op | 参数 | 结果与主要错误 |
|---|---|---|
| `approval.approve` / `approval.reject` / `approval.cancel` | `id` | `{id, status:'applied'\|'rejected'\|'cancelled', proposalId, txId?, message}`；批准即应用存储计划；`PROPOSAL_*`/`PLAN_*` |
| `approval.restage` | `id` | 对 stale 的 history.undo/restore 或 stale skill 写计划重新 propose，返回 `{id,status:'pending',proposalId,restagedFrom,message}`；其他计划 `PLAN_NOT_APPLICABLE` |
| `history.undo` | `name, v? \| unitId?` | `UndoData`（`action:'undo'\|'restore'`, `pending`, `proposalId?`, `txId?`, `rev?`）；`v` 与 `unitId` 互斥；可落待批；`UNDO_UNAVAILABLE`/`STALE`/`PROTECTED` |
| `skills.pin` / `skills.unpin` | `name` | `WriteAck`；`SKILL_NOT_FOUND`/`PROTECTED` |
| `skills.archive` | `name, absorbedInto?, summary?` | `WriteAck`（归档；`absorbedInto` 豁免裸删确认） |
| `skills.restore` | `name` | `WriteAck{txId,rev}`；直接应用（免审批） |
| `merge.decision` | `rowId, verb: approve\|reject, sessionId?` | `MergeDecisionResult`；失败映射为 typed code（未知服务码归 `VALIDATION_FAILED`） |
| `curator.run` | — | `ignoreGates:true` 立即整理，返回服务结果 |
| `curator.pause` | `paused`（必填布尔） | 暂停/恢复；缺 `BAD_REQUEST` |
| `curator.suppress` | `name, reason?` | 抑制技能；`serviceResult` 失败映射 code |
| `curator.unsuppress` | `name` | 解除抑制 |
| `maintenance.run` | `mode?`（仅 run/facts，默认 run）、`timeoutMs?` | run 写报告并受冷却；facts 只读返回事实。旧 probe 已移除并返回 `BAD_REQUEST` |
| `maintenance.cancel` | `runId?` | 只取消本进程拥有的运行 |
| `maintenance.handoff` | `runId?` | 返回 `{ok, message?, prompt?}`；失败映射 code |

**契约决定**（`DCR-G3-3`/`G3-4`/`G3-5`）：`approval.release` 已删除（不在 COMMAND_OPS，旧路由映射为 null）；`approval.restage` 对 stale history.undo/restore 与 stale skill 写计划重新提案（其他计划 `PLAN_NOT_APPLICABLE`）；D12 旧 `skill-history/stats` 映射到 `overview` 有界统计（旧 usage/feedback 全量字段未含，记录为缺口）；D13 旧 `skill-history/health` 无 v1 op，不设对应查询（旧 UI 改走 `skillHealth.rows` / `skills.health`）。`/evolution migrate state` 已按 DCR-12/DCR-21 退役，不在 25 项命令表；旧 1.0 迁移使用独立 `evolve-migrate`。

## 旧路由映射

1.0 不再注册 `/api/dsh-evolution/*`；20 条旧路由的落点由 `shared/contract.ts` 的 `LEGACY_ROUTE_MAP` 声明，供迁移与旧 UI 对照（`null` 表示无 v1 op）：

| 旧路由 | v1 op / 去向 |
|---|---|
| `GET /api/dsh-evolution/approval/pending` | `approval.pending` |
| `GET /api/dsh-evolution/approval/preview` | `approval.preview` |
| `POST /api/dsh-evolution/approval/approve` | `approval.approve` |
| `POST /api/dsh-evolution/approval/reject` | `approval.reject` |
| `POST /api/dsh-evolution/approval/release` | `null`（`approval.release` 已删除） |
| `POST /api/dsh-evolution/approval/restage` | `approval.restage`（stale history.undo/restore 与 skill 写计划重新提案） |
| `GET /api/dsh-evolution/skill-history/skills` | `history.skills` |
| `GET /api/dsh-evolution/skill-history/versions` | `history.versions` |
| `GET /api/dsh-evolution/skill-history/versions/diff` | `history.diff` |
| `GET /api/dsh-evolution/skill-history/versions/body` | `history.body` |
| `POST /api/dsh-evolution/skill-history/undo` | `history.undo` |
| `GET /api/dsh-evolution/skill-history/stats` | `overview`（等价，旧全量聚合未含） |
| `GET /api/dsh-evolution/skill-history/health` | `null`（无 v1 op；健康走 `skillHealth.rows`） |
| `GET /api/dsh-evolution/skill-health/rows` | `skillHealth.rows` |
| `GET /api/dsh-evolution/merge/view` | `merge.view` |
| `GET /api/dsh-evolution/merge/rows` | `merge.rows` |
| `GET /api/dsh-evolution/merge/body` | `merge.body` |
| `GET /api/dsh-evolution/merge/history` | `merge.history` |
| `POST /api/dsh-evolution/merge/decision` | `merge.decision` |
| `GET /api/dsh-evolution/diagnostics` | `diagnostics.view` |

方法从 GET 改为统一 `POST`（`query`/`command` 分流）；旧查询参数改为 `params` 对象；旧响应包装改为 `{ok, rev, data}` / `{ok:false, error}`。旧客户端需按上表改写，不存在兼容双轨。

## 命令面行为细节

**帮助**：`/evolution` 或 `/evolution help` 输出：

```text
可用的 /evolution 子命令（共 25 项）：
  merge <subcommand> [<args>]                 转发 merge 子命令
  pending [--detail]                          列出待批准的提案
  ...
```

每行是 `<usage>` + 摘要。平台命令的 `input.hint` 是 25 条 usage 用 ` | ` 连接的长提示；`/graph` 的 hint 是 `[detail|edit|delete] <nodeId> [text]`。

**解析与错误示例**（错误文本后可能附一行帮助提示）：

```text
[BAD_REQUEST] {"command":"/evolution","reason":"unknown-subcommand","name":"nope"}
[BAD_REQUEST] {"command":"/evolution","reason":"unknown-flag","name":"params","flag":"--bogus"}
[BAD_REQUEST] {"command":"/evolution","reason":"missing-value","name":"params","flag":"--group"}
[NOT_IMPLEMENTED] {"command":"condense","name":"release-gate","reason":"no platform llm route is mounted for the governance model"}
[BAD_REQUEST] {"command":"skill pin","field":"name","reason":"required"}
[BAD_REQUEST] {"command":"skill undo","field":"to","reason":"to-unit-mutex"}
[BAD_REQUEST] {"field":"to","reason":"version-format","value":"abc"}
[UNKNOWN_GROUP] {"group":"nope","groups":["review","write-caps","memory","curator","library","deployment","merge"]}
```

**成功输出形态**：

- `pending`：`待批准的提案（共 N 条）：` + 每行 `id \t kind \t status \t ops=N \t summary`；`--detail` 追加 `title=`/`applicable=`/`actions=`；空时“当前没有待批准的提案。”。
- `doctor`：`Doctor @ <ISO>` + facts 行 + runtime 行 + home 计数 + services + diagnostics 条数；`--json` 输出完整报告。
- `params`：每行 `id \t group \t tier \t applies \t source [\t (legacy: alias)] [\t value JSON]`，末行 `共 99 项参数；分组：...`；`--json` 输出 `{params}`。
- `curator`/`maintain`/`merge`/`pending` 的其它结果：若服务返回 `{message}` 则打印 message，`{report}` 则打印 report，否则 pretty JSON；空值为“（无）”。
- `mutations`、`skills refresh`、`skill history`、`restore`/`undo` 等有固定文本格式（见源码 `platform/commands.ts` 的 `format*`/`*Text` 函数）；输出文案不作为契约，脚本请按 `code`/JSON 字段或 `--json` 判断。

## 常用流程示例

**首次检查**

```text
/evolution doctor
/evolution params --group write-caps
/evolution pending --detail
```

**开审批后处理一条记忆写入**

```text
# 设置页打开 evolution-approval.enabled，或 profile 行配置里写 evolution-approval.enabled: true 并重启
/evolution pending
/evolution approve <id>        # 或 /evolution reject <id>
```

**修改技能并回退**

```text
/evolution skill history release-gate
/evolution skill undo release-gate --to v3
/evolution skill undo release-gate --unit <unitId>
/evolution skill restore release-gate
```

**合并（当前状态）**

```text
/evolution merge scan                 # 确定性候选列表
/evolution merge status               # pending 队列（无作者时通常为空）
/evolution merge pair a b --target merged --mode create-umbrella  # live-session merge.author Agency 子代理任务生成待批合并 Proposal（无平台 subagent 为 NEEDS_LIVE_SESSION）
/evolution merge undo --run <txId>    # 撤销一次已提交的合并事务
```

**维护与整理**

```text
/evolution maintain --facts
/evolution maintain
/evolution maintain report <runId>
/evolution curator run
/evolution curator report
/evolution curator nominate alpha beta
/evolution review skill --deep --skills=alpha,beta
```

**直接调用两条路由**（脚本/客户端）

```powershell
$body = @{ op = 'skills.detail'; params = @{ name = 'release-gate' } } | ConvertTo-Json -Compress
Invoke-RestMethod -Method Post -Uri http://<host>/api/evolution/v1/query `
  -ContentType 'application/json' -Body $body
# 写：POST /api/evolution/v1/command  { "op": "skills.pin", "params": { "name": "release-gate" } }
```

路由需要平台层准入（Host/Origin/凭据/owner）；在宿主外直接调用时按平台的要求带凭据/来源，非 owner 会被平台拒绝（403），1.0 路由本身不做登录。维护/合并的会话相关 op 在路由层不伪造会话；`/evolution` 命令在会话内由命令层传入会话上下文（如 `merge approve`、`/graph edit`）。

## 错误与退出速查

- 命令：`[CODE] {json params}`；错误码分组见 [errors.md](errors.md)。
- 路由：HTTP 404/405/413/400 用于传输层错误；业务/校验/领域错误一律 HTTP 200 + `error.code`；`API_ERROR_CODES` 与领域 `ERROR_CODES` 共用 `error.code` 空间。
- CLI：`evolve-migrate plan|stage|verify|switch|rollback` 成功输出 JSON 并退出 0；失败退出 1 并在 stderr 输出 typed JSON 错误；用法错误退出 2；`verify` 以 Vault/物化校验通过与否返回 0/1。
