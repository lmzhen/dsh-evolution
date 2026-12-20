# WP3 Slice 3A 验收：空支撑文件平台 read 证据候选修复

- 日期：2026-12-19；设计：[WP3-slice3a-empty-support-read.md](../design/WP3-slice3a-empty-support-read.md)
- 状态：**Slice 3A 完成**；WP3 仍进行中（M-01/M-02/S-01/S-03/M-03/S-05/G-01/D-03/M-04/H-01/G-02 等）
- 覆盖：`03 S-02`（P1）

## 修改（`src/platform/tool-evidence.ts` `supportReadCandidates`）

- window 分支 footer 按文件行数选择：
  - `window.totalLines === 0`：`'(End of file - total 0 lines)\n</content>'`（与平台 formatReadOutput 空文件单换行 footer 一致）
  - 非空文件：保留原 `\n\n(End of file - total N lines)\n</content>` 严格形状
- `resultText.replace(/\s+$/,'').endsWith(footer)` 仍校验完整读取；`readWindowCandidates(window)` 对 offset=1/lines=[]/totalLines=0 已返回 `['', '\n']`
- 非空文件、截断行、部分 offset、错误 footer 的拒绝逻辑保持不变

## 测试

`tests/platform/tool-events.test.ts` helpers 测试追加：

- `const empty = readResult([])`（helper 按平台空文件单换行形态生成）
- `supportReadCandidates(empty.text, empty.meta)` → path 为 guide.md、`candidates === ['', '\n']`
- 既有非空候选 LF/尾LF/CRLF、截断/offset/footer 拒绝、read evidence 记录等全部通过

## 验证（2026-12-19）

- 定向：`tests/platform/tool-events.test.ts`：**9/9 pass**
- 全量默认测试：**576/576 pass，0 fail，0 skipped**（lab `wp3-slice3a-full.log`）
- `verify-budget`：`verdict 0`，violations=[]；`src.total 40,856/50,000`、`src.platform 3,981/4,000`（接近上限）、`src.maxFile 599/600`、`tests.lines 21,665/55,000`
- 未发布、未打 tag

## WP3 剩余

- M-01/M-02 记忆预算/超限注入证据、S-01/S-05 extract 语义、S-03 资源级读证据、M-03 replace 重复、G-01/G-02 健康/图单快照、D-03 preflight blob、M-04 本地日期前缀、H-01 probe detail 等
- 其他 WP 未完成项见 PROGRESS。
