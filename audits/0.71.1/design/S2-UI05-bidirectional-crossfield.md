# S2 单点 UI-05 设计（第一部分）：跨字段 stale≤archive 双向校验

- 输入：`06 UI-05（P2）`：只有 archiveAfterDays 声明 atLeast staleAfterDays，反向编辑 staleAfterDays > 已存 archiveAfterDays 被误判合法；数值整数/min/max 校验未镜像 schema。本片先消除跨字段单向漏洞：`invalidReason` 当 field.key==='staleAfterDays' 且 peerField.key==='archiveAfterDays' 时要求 stale ≤ archive，否则返回 invalidAtLeast（peer=archiveAfterDays 值）；保留 archive.atLeast=stale 原方向。补 config-schema 纯函数双向测试（stale='100', archive='40' 报 invalidAtLeast；反向已报；合法/空值通过）。整数/负值/上限镜像待后续（记录剩余）。
