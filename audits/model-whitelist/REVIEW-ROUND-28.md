# 模型白名单设计 v29 · 第二十八轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`MODEL-WHITELIST-DESIGN.v29.md` sha256 `a92b4004423475456af4016936e32f5b5861a78018f61a3ceea34eafb345a64c`；`COPY-DECK.md` sha256 `aacc668bf44411653fd545b8253e659753cc86e6217b2af60969180af6fcf83a`；评审期间未改。
- 仓库 HEAD `7befffaa3`；rc5 `42235f12`。
- 评审者：`reviews/round-28/R82-protocol.md`（**changes-required**，0 高/1 中/7 低）、`R84-product.md`（**pass-with-nits**，0 高/0 中/11 低）；`R83-architecture` 因传输失败（TRANSPORT）未落盘，本轮无架构裁决，第二十九轮对 v30 重拉三位全新评审。
- R84 已核 v29 的立即整理契约主干成立（用户可见路径可达）；R82 实锤剩余中项：页面局部 notice 优先于 `commands.notice`，旧 `ok` 会盖住 skip 的 `info`。
- 结论：v30 修复后重拉第二十九轮（含架构）。

## 1. 中阻塞与 v30 裁决

| # | 发现（来源） | 回查/判断 | v30 修复 |
|---|---|---|---|
| 1 | R82-M1：`Curator.tsx:124` 是 `notice ?? commands.notice`——页面局部 `notice` 优先；`:99/:73` 局部仅 ok/error；`:112` 立即整理 onClick 不清局部 notice；`:74-91` 暂停/不再整理/恢复整理写局部 `ok`。复现：先暂停→立即整理白名单 skip→hooks 置 `commands.notice=info` 但 banner 仍取旧局部 `ok`（绿色“已暂停自动整理。”），ResultCard 刷新但 toast 文案/非绿不成立；G0-11 从干净页面起手抓不到 | 实锤（`Curator.tsx:73-74,91,99,112,124,136`） | **入口“立即整理”onClick 先 `setNotice(null)` 清页面局部 notice**；`commands.notice` 三态原样透传（info 不折 ok）；局部 state/`CuratorActionCtx` 类型含 `info`；`:136` 样式/role 三态（error→danger、info→`.evo-notice.info` 中性/`role=status`、ok→`.evo-notice.ok`）；**G0-11 加两例**：先暂停/不再整理/恢复整理→立即整理 skip 仍 info 中性；同前置正常成功仍 ok 绿；加 ResultCard 含本地化 skip 句、上次结果刷新为 `{本地化 skip 句} · {plainCuratorSummary}` 内容断言；COPY §6 实现备注 |
| 2 | R82/R84 低：de/ru 末段真实为 `Fehlgeschlagen 0`/`Ошибок 0`（非中文“失败 0”）；G0 未显式 de/ru、G0-7 缺无草稿 off→on 正向；empty-list 模板字面 `<provider>/<model>`；`CuratorViewData.reportDegraded` 未入 contract 清单；onInserted 抛/reject/source 形状；normalize llm 对象校验；更多说明用户词/主路径/findings=0/Section off key/`待批` 8 语；文档尾 L239 v27、L268 字面 `\n`；deep-run 归属；§6 契约重复 | 实锤/建议 | 390 断言按 locale（zh `失败 0`/de `Fehlgeschlagen 0`/ru `Ошибок 0`）；G0-7 加“无草稿 off→on 成功写 mode=true”；COPY empty-list 模板统一 `model=<model or unknown>`；`shared/contract.ts` 列 `CuratorViewData.reportDegraded?: true`；G0-11 加 onInserted 抛/reject/source 形状/`normalize` llm 对象校验；更多说明限定范围已写；主路径已补 curator/condense；文档尾重写为逐行 bullet（v30/第二十九轮、v29 冻结、R83 传输失败说明）；空名单/模板修正；COPY v30 |

**结论**：第二十八轮 R82 1 中、R84 通过；v30 修复后重拉第二十九轮三位全新评审。

## 2. 取舍说明

- 立即整理：不改 hooks；入口清局部 notice（`setNotice(null)`）避免旧 ok 遮命令 info；三态透传+info 中性样式；正常成功仍 ok。
- 390/国际化：断言用 locale 实际末段（zh/de/ru）；非 text 数字不变；390 末段可见+scrollWidth。
- 文案/契约：empty-list 模板 `<model or unknown>`；reportDegraded 入 contract；文档尾清理；G0-7/11/15 补正向/内容/两例。

## 3. v30 变更摘要

1. Curator 入口 `setNotice(null)`；commands.notice 三态透传；局部类型含 info；三态渲染；G0-11 两例+内容断言；COPY §6 备注。
2. 390 断言按 locale（zh/de/ru）；G0-7 无草稿开启；G0-15 同步。
3. empty-list `<model or unknown>`；contract `reportDegraded`；onInserted/source/normalize llm 断言；文档尾重写/v30；COPY v30。

## 4. 仍需注意/未验证

- G0-1..15 全未真机；G0-10 需 `--typescript D:\dsh\_lab\rc5-source\node_modules\typescript` +R01；暂停/恢复→立即整理 skip 的中性 toast、ResultCard 文案、上次结果 `{skip} · {计数}`、390 de/ru 末段、onInserted 抛/reject/source、available、notice-inject 同 id/source、platform/rows AST、8 语/母语均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 静默；未审计会话不触发；多 prepend（最低 rc5）；真实模型/桌面/8 语母语/390/暗色/读屏未验；真实模型发布硬门；lastSkip 已砍；COPY v30。
- v30 待第二十九轮全新独立评审（含架构）；通过前不进入实现。

## 5. 归档

- 报告：`reviews/round-28/R82-protocol.md`、`R84-product.md`；`R83-architecture` 传输失败无报告（第二十九轮重拉）；本文件 `REVIEW-ROUND-28.md`。
- v29 冻结 `MODEL-WHITELIST-DESIGN.v29.md`（`a92b4004…`）；v30 写入 `MODEL-WHITELIST-DESIGN.md`（冻结 `.v30.md`）；`COPY-DECK.md` v30。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
