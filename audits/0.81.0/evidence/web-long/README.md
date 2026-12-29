# web-long 长会话复制测试证据（0.81.0，post-tag 补测，2026-12-29）

本目录记录把桌面端标准主会话快照复制到 web home 后的真机续跑结果。

- `copy-hashes.txt`：复制前后桌面源与 web 副本 SHA256（复制当时三者一致）。
- `desktop-selected-sessions.json`：3 个样本的扫描元数据。
- `source-drift-note.txt`：桌面源 `3f47` 在测试期间被用户自己的桌面对话继续追加 turn 115/116 的说明（Web 测试用的是复制时快照）。
- `resumed-session-event-details.json`：复制点之后各会话的事件结构摘要（类型、seq、usage、header tools 数、surfaceOp、工具增删名称等；不含消息正文）。
- `review-report-run_*.metrics.json`：aux review artifact 中**仅保留**执行指标（usage、requests、toolCalls、trace、cacheMiss、状态等）。为保证个人信息/对话内容不进入仓库，`finalText`、`findings`、`warnings`、`actions`、`execution.report` 与正文已移除；原始 artifact 仍在 `D:\dsh-homes\web\evolution\state.db`。
- `review-meta-state.json`：测试后 `review.last`、成功长会话 `review.state` 与两个失败副本的 `review.state` 计数。
- `result-eaf0-failed.json` / `result-54f3-failed.json`：失败副本的父回合结果与事件类型增量。
- `result-3f47-turn2.json`：成功样本第二个 Web 回合的抓取结果（第一个回合的结果文件被第二次运行覆盖；第一回合指标见 `resumed-session-event-details.json` 中 turn 112 的 usage 与 `review-report-run_faa22b982e894370.metrics.json`）。
- `small-sanity.json`：短回合 sanity check 结果。
- `harness-web-long-test.mjs`：测试驱动（运行时从日志获取 token，不落盘；输出记录到 `D:\dsh\_lab`）。
- `stable-dump-config-after-long.log`：测试结束恢复稳定配置后的 web `--dump-config` 输出（12 个家族行 + bundle 标题）。
- `rootcause/`：根因归因证据——模型能力、请求重建、tools 缓存 A/B、缺附件 `prepareImages` 复现与附件存在性统计；结论见 `audits/0.81.0/LONG-SESSION-ROOT-CAUSE.md`。

测试后 web profile `cordis.patch.yml` 已恢复为稳定版本（与 `D:\dsh\_lab\web-081-stable-patch.yml` 一致），3080 宿主重启为 PID 18312（runtime 0.81.0）。测试副本保留在 `D:\dsh-homes\web\sessions` 下：`eaf0`/`54f3` 含测试产生的 error turn，`3f47` 含 2 个 completed turn。
