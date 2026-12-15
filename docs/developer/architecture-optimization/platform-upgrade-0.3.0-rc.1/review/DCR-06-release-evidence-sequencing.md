# DCR-06：发布证据三件套的时序（reviewer4 P1-3）

- 状态：决定（2026-12-15）；待发布时复核确认。
- 背景：第四轮复核 P1-3 指出 `packages/scripts/review-receipt.json`（tree d424… / tag v0.67.0）、`host-readings.json`（0.2.2-rc.5 / 0.67.0 / 旧 artifact sha）、`release-evidence-rehearsal.json`（0.67.0 / 0.2.2-rc.5 cohort）仍是 0.67.0 释放记录，与 0.68.0/0.3.0-rc.1 候选冲突；`verify-tag-evidence`/bind 步骤会硬失败。

## 事实

- 三份文件不是产品源码/运行期输入，而是 **tag 时 C5 步骤的发布输出**：`review-receipt.json` 必须由最终独立复核对 **最终 tag 树** 给出 pass 后才能写；`host-readings.json` / `release-evidence-rehearsal.json` 必须是 0.68.0/0.3.0-rc.1 真实宿主的 S1–S4 读数（含 artifact sha、cohort、traceability）。
- 当前候选树：最终独立复核仍是 **BLOCKED**（本轮 reviewer4 P0=0/P1 剩余），真实模型/PTC 未验；因此**不能也不应**把回执写成 pass、把 0.67 读数改写成 0.68。伪造这些读数会直接违反“不得以假证据过门”的纪律。
- 0.67.0 的同样顺序已完成过（04 §73 的记录：C5 允许只改这三份 + 回执；`verify-tag-evidence` 在 tag 树上复算）。

## 决定

1. 三份文件保持 0.67.0 释放记录不动，**不伪造** 0.68.0 的 pass 回执或未实测的 S1–S4 读数。
2. 发布顺序固定为：最终代码/门禁 → 真实 host（0.3.0-rc.1 + 0.68.0）S1–S4 读数 → 最终独立复核对最终树 **P0=P1=0** → C5 写 `review-receipt.json` / `host-readings.json` / `release-evidence-rehearsal.json`（含新 tree/artifact sha/cohort）→ `verify-tag-evidence`/bind 复算 → tag/publish（用户批准）。
3. 在此序列执行前，当前候选 **不可 tag/publish**；`verify-tag-evidence` 当前失败是预期的“C5 尚未发生”，不是通过修改源码/证据文件来消除。
4. 本 DCR 不构成豁免：最终发布前必须有真实 0.68.0/0.3.0-rc.1 读数与回执，并由 release workflow 绑定复算；若 reviewer 要求在这些文件更新后再复核，则复核在 C5 后执行。

## 验收

- 最终 tag 树：三份文件与 tag tree/artifact sha/cohort/traceability 一致；`verify-tag-evidence` 通过；C5 的 diff 仅这三份文件（与 0.67.0 的 G67E-P2-01 约束一致）。
- 回执中的 verdict/findings 来自真实复核；host 读数来自真实 0.3 宿主 + 0.68.0 安装；不得从 mock/前版本复制。

## 复验更新（2026-12-15）

- reviewer4 复验（13-fourth-review-recheck.md）接受 DCR-06 的 C5 时序，P1-3 不再判代码 P1、但不判关闭；条件：回执/读数来自最终树与最终 dist 字节、C5 只改三件套、C5 后复核 bind/verify-tag-evidence。
- 最终 dist 已于 10:07 重打（含 P2-A 的 history client fetch 透传清理、README/seam 清理）；最终 fresh 验证使用 **host-run20**（from-dist，profile 包无 src，README 无 review-child，旧 alias 0，preset-isolation 0；host.err 0 行；browser.json 原始输出 errors=[]/logs=[]）。S1–S4 读数必须在 host-run20 同一最终 dist 上重测后写入 C5。

## 2026-12-15 补记

- 真实模型 PTC review（memory + skill）已在最终 dist 的 host20 上完成（activity.json toolMode=ptc/status=completed/review_done），见 04 §114；真实模型验证边界仅剩 review 写回/write origin（本轮 report 无变更，未触发）与 clean install PTC 复验。
- C5 仍须：最终 dist 上 S1–S4 真实读数 → 最终复核回执 → 三件套 → bind/verify-tag-evidence → 用户批准 tag/publish。
