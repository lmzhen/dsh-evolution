# WP1 Slice 4B-6：路径历史索引不再截断 100k commits

## 依据与根因

WP1 4B-4 缓存仍调用 `listCommitChanges(100000)`；超过十万次内容提交的更老路径变化会被缓存索引遗漏。SQLite `LIMIT ?` 支持 `Number.MAX_SAFE_INTEGER`，且全局 revision 的完整历史扫描已采用同一边界。这里只移除读取上限，仍保留按 headSeq 失效的紧凑索引、不改 schema/算法。

## 验收

主会话亲自修改并跑 reader/reachability/history 定向与全量、预算、真实构建；不新增子智能体编辑。
