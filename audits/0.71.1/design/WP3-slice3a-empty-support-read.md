# WP3 Slice 3A 设计：空支撑文件平台 read 证据候选修复

## 读文档 / 定性

- 输入：`03 S-02（P1）`：`supportReadCandidates()` window 分支固定要求 resultText 以 `\n\n(End of file - total N lines)\n</content>` 结尾；平台 `formatReadOutput` 对 0 行文件 body=footer，实际 `<content>\n(End of file - total 0 lines)\n</content>` 只有单个换行（content 与 footer 间无空行）；endsWith 失败返回空候选。模型用 write_file 创建空支撑文件后 read 无法记 support 证据，随后覆盖/删除被 READ_REQUIRED，无法自愈。
- 目标：window 分支对 `totalLines===0` 使用与平台一致的单换行 footer 形态 `(End of file - total 0 lines)\n</content>`（允许结尾空白 trim 后 endsWith）；readWindowCandidates(empty) 已返回 ['', '\n']；非空文件仍要求原 footer（避免把截断/部分输出误认完整）；无 meta 分支不变。

## 设计

- `platform/tool-evidence.ts supportReadCandidates`：
  - `const footer = window.totalLines === 0 ? '(End of file - total 0 lines)\n</content>' : `\\n\\n(End of file - total ${window.totalLines} lines)\\n</content>``
  - 同样 `resultText.replace(/\s+$/,'').endsWith(footer)` 校验；其它 window/lines/path 校验不变。
- 测试 `tests/platform/tool-events.test.ts` 追加在 helpers 测试中：
  - `const empty = readResult([])`（helper 已生成平台单换行 empty 形态）
  - `supportReadCandidates(empty.text, empty.meta)` → `{path, candidates:['','\n']}`
  - 现有非空、截断、offset、footer 拒绝测试回归。
- 验收：定向 tool-events tests + full；budget；PROGRESS WP3 标进行中（Slice 3A）。
