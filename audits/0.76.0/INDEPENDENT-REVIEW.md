# 0.76.0 独立复核（第 1 轮）与逐条处理

- 复核者：独立子智能体 `rootfix-reviewer`（只读；不改文件、不写 git/GitHub）
- 复核对象：提交 `61d13a726`（三项根治）对照 `D:\dsh\dsh-evolution-1.0` 当前分支
- 复核方式：读实现 + 直接运行新模块探针；#34 对照 `T-Auto/dsh-ops@HEAD` 远程真实源码（`src/projections/native/{render,line-encoding,ranges}.ts`、`src/capabilities/registry.ts`、`src/policy.ts`、`read-observation.ts`、`read-evidence.ts`）；未安装真实 dsh-ops。

## 第 1 轮结论

- PR #36：**源码级正确，无 P0/P1**（对照 rc.4 `forAdapter`、`RequestUserInput`、`llm-deepseek`/`llm-pi-ai` replay 路径）；如实标注未做真实宿主/真实模型 aux review E2E。
- Issue #35：原始四例真修，但发现 Markdown 边界 P2（见下）。
- Issue #34：发现 **3 个 P0/P1 级缺口**（首轮阻断发布）与 5 个 P2：

| 编号 | 级别 | 问题 | 证据 | 处理 |
|---|---|---|---|---|
| P1-1 | P1 | dsh-ops `inspect` 对含反斜杠/tab/控制字符的行使用可逆转义（`\`→`\\`、tab→`\t`、控制→`\uXXXX` + reversible escapes notice），逐行原样比较永不匹配 | dsh-ops `line-encoding.ts:3-8`、`render.ts:110-113`、`ranges.ts:49-52`；旧 `support-read.ts:223-247` | 新增 `decodeReversible`，仅当非编号 notice 声明 `rendered line(s) use reversible escapes` 时展开解码候选；`N | text` 同时尝试保留/去除分隔空格；加入真实 escaped fixture 回归 |
| P1-2 | P1 | 一次完整读多个 support 文件（`ops_read_files`/多文件结果）被整体判为歧义，全部零证据/零 usage | dsh-ops `ranges.ts:29-54`；旧 `support-read.ts:269-281` | `observeSupportRead` 返回全部 `matches`，按 hash 分组：同 hash 多 target 才判歧义并全部拒绝；不同 hash 的 target 逐个记录 evidence+usage；`platform/tool-evidence.ts` 循环落账；回归覆盖 |
| P1-3 | P1 | compact 格式 `N|text` 的 `\s?` 吞掉缩进首空格；`[Base: "..."]` + `=== FILE: "basename"` 的 JSON 转义 Windows 路径无法命中 root probe；cwd 相对参数不被 `mapSupportPath` 接受 | dsh-ops `ranges.ts:39-47`；旧 `support-read.ts:205,163-178` | `N|text` 保留原文并同时尝试去掉一个分隔空格；解析 `[Base: JSON字符串]`、`=== FILE: JSON字符串/裸路径 (Lines|Hex ...)` 并组合 base+basename；新增 `N|` 缩进、Windows 路径、多文件 `[Base]` fixture 回归 |
| P2-1 | P2 | reference definition 角度目标 span 偏移 `-2` 应为 `-1`，`[id]: <./x.md>` 从 citation 退化 foreign | `reference-citations.ts:137-143` | 修正偏移；回归覆盖 `[guide]: <./guide.md>`、`[missing]: <./missing.md>` |
| P2-2 | P2 | 链接 label 内嵌图片（`[![alt](./missing.png)](./page.md)`）只记录外层 destination | `reference-citations.ts:166-215` | 外层链接解析后递归扫描 label 内 destination/code span 并偏移；回归覆盖两目标 |
| P2-3 | P2 | 截断标记整段匹配：漏 dsh-ops `TruncatedBy:`/`Display incomplete`/`complete=false`/`more lines; nextOffset=`，且会误伤正文自带 `(truncated)` 的完整读 | `support-read.ts:68,224` | 只检查非编号 notice 行；补齐 dsh-ops 标记；回归覆盖 `more lines; nextOffset` 拒绝 |
| P2-4 | P2 | `[^1]: setup.py ...` 脚注被当 reference definition | `reference-citations.ts:137` | refDef 排除 `[^...]:`；回归覆盖 |
| P2-5 | P2 | `docs/tools.md:55` 仍写“受支持的文件读工具”；`:139` 未说明多文件与真实格式范围 | `docs/tools.md:55,139` | 两处同步为内容证明、任意工具、多文件、dsh-ops 视图 |

补充：复核指出 SKILL.md 中 `[x](./references/a.md)` 仍是 foreign（旧测试锁定的既有边界，非本次引入），`docs/tools.md` 与证据已注明该边界不属于 #35 原始范围。

## 复核后本地验证（工作树）

- `node --test "packages/evolution/tests/**/*.test.ts"` → **610/610 pass，0 fail**（新增真实格式回归后；bump 后完整套件）。
- G01–G08：**8/8 PASS**（G07 25/25 anchors killed；G08 3/3 tarballs，`evolution` 802104 B / all 5284 B / host 4092 B）。
- `check-freeze`：122/122 checked，changed/missing/approved 全空（0.76.0 ledger 已重基线）。
- 真实 dsh-ops 源码核对：本机无 dsh-ops 安装/副本；参考源码取自 GitHub `T-Auto/dsh-ops@HEAD`，格式已按 `render.ts`/`line-encoding.ts`/`ranges.ts` 一比一构造 fixture。

## 第 2 轮复验

待 `rootfix-reviewer` 针对 P1-1/P1-2/P1-3 与 P2-1..5 的修复给出关闭/未关闭结论（收到后更新本节）。
