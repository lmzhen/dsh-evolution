# 04-commands-ui：host 命令、UI、client-kit、路由/fallback 审计

- 审计对象：`packages/evolution-commands`（命令表/解析/派遣/doctor/诊断路由/生成 i18n）、`packages/evolution-ui`（settings + skill-history 面板）、`packages/evolution-merge-ui`（merge 面板）、`packages/evolution-client-kit`（client 注册/seam/locale/生成物）、`packages/evolution-host`（客户端座位与注入清单相关 tests），以及 `packages/scripts` 中相关生成器与门禁。
- 仓库 HEAD：`4ad3fb3df`；只读，未改代码，未运行测试/浏览器（时间盒 20 分钟，纯静态走读）。
- 平台语义对照：`D:\dsh\harness-rc5`（`locale/src/client/index.ts`、`ui-slots/src/index.ts`、`ui-settings/src/client/contract/slots.ts`、`ui-layout`、`client/AGENTS.md` 的 slot/locale/store 规则）。
- 严重级别沿用本组 README：P0 数据丢失/核心写路径不可用；P1 核心功能错误/门禁失败；P2 技术债/架构不合理/可维护性与用户可感风险；P3 死代码/局部优化。

## 摘要

- 命令侧骨架是这一片里最扎实的部分：`HOST_COMMAND_DEFS` 一张表驱动 parser/help/usage/flag 查询，29 条命令与 `index.ts` 的 `switch (def?.id)` 29 个分支双向对齐（`verify-command-table.mjs` C 段两个方向检查），`buildSurface`/`parseCommand` 有独立 spec，生成 i18n 表 76 key × 8 locale 与 catalog 完全一致（逐个比对无缺无余）。
- 但有两条契约级缺口：**①「人类输出 locale 只在输出边界的一半生效」**——`hostCommandText`/`hostErrorText` 只覆盖 summary/help/部分 doctor 行，`/evolution` 的大量用户可见输出（用法错误、learn/review/offload/condense 结果、`skills.refresh`、`maintain` facts、doctor 的 label 全表）是中文硬编码，8 语基础设施被绕过；**②命令面 fallback 不是单一事实源**——merge 面板手写第二份命令表、skill-health 的 fallback 指向一个「只清缓存、没有输出」的命令，而生成表声称是「ONE home」。
- UI 状态管理整体高于预期：`MergeStore` 有 token 防串写、blocked→idle 收敛、后台刷新保留旧行、dispose；`pending-state.ts` 把 loading/empty/failed 三态与 preview 竞态做成纯函数并有测试；`WorkbenchStore` 明确「用户显式选择优先」。主要债集中在初始化期冻结的值（locale fallback、平台服务引用、平台菜单 row）与重复声明（seam、fallback、插值器）。
- 未发现 P0。P1 两条：命令输出本地化半覆盖、fallback 双源/漂移。P2 集中在 locale 源分叉、语言切换后的冻结文案、插值器语义相反、helpKey 死字段、seam 复制、平台菜单一次性求值、merge 队列切 tab 用缓存不校验。P3 是注释/文档漂移、大小写解析口径、`bind` 每次查询重建。

## 发现

### P0

无。命令派遣、surface 生成、诊断路由缓存/预算（`diagnostics-route.ts:50-100`：in-flight 共享、TTL、超时用 fallback 而非拒绝、失败不缓存）经走读没有可当场证明的数据损坏或核心写路径不可用问题。

### P1

#### P1-1 人类可读输出只本地化了一半：locale 解析器存在，但命令输出主体仍是中文硬编码

- 位置：本地化入口 `packages/evolution-commands/src/host-locale.ts:13-24`（`resolveHostLocale`）、`:32-35`（`hostCommandText`）、`:44-46`（`hostErrorText`）；未走入口的硬编码输出集中在 `packages/evolution-commands/src/index.ts:150,156,535,537,567,596,616,671-672,675-720,729,844,848,1022-1025`，以及 `doctor.ts:890,893,896,940` 与 `doctor-view.ts:82-125` 的整张 label 表。
- 证据：
  - 已本地化的只有少数边界：`index.ts:1343-1345`（help 头/未知子命令）、`approval-commands.ts:49-69`、`curator-command.ts:36-99`、`migrate-state.ts:30-92`、`doctor.ts:1049-1098` 的状态词与装饰句；
  - 其余用户可见文本直接拼中文：例如 `index.ts:1022-1025` `return ok('已请求重读技能目录：缓存已丢弃，下次查询时重新读取。')`；`index.ts:687-688` `'offload 子智能体不可用：' + channel.state.reason`；`index.ts:671-672` learn 的两种结果；`index.ts:616` review 注入结果；`index.ts:535`、`675`、`718` 的 usage 错误；`index.ts:729` 写入审批提示；`index.ts:844,848` maintain/merge 结果；
  - `doctor.ts:1093` 把 `fact.label`（来自 `doctor-view.ts:92-100` 的中文 label 表）直接拼进输出，并用硬编码全角冒号 `'：'`；`doctor-view.ts:82-90` 的 fact home、`:117-125` 的 `FORM_WORDS` 同为中文常量，**没有任何 locale 分支**；
  - `host.locale` 的取法（`host-locale.ts:16-20`）只读 settings 的 `locale.preference` 行；没有 preference 时固定 `zh`，显式未知值才回退 `en`。而平台客户端的 active locale 是浏览器推导的（rc5 `packages/client/locale/src/client/index.ts:324` `resolveActive()`，`getLocale()` 见 `:205`），所以「英文浏览器 + 没手设偏好」= UI 英文、`/evolution` 全中文。
- 影响：家族为 8 语做了生成表（76 key × 8 locale 全齐，见下方 P2-4），但命令面主体用户（跑 `/evolution doctor|learn|review|offload|condense|pending` 的人）在 en/ja/es/fr/de/ru/pt 下看到的是中文夹英；`/evolution doctor` 是安装/故障排查的**第一入口**，其 facts/runtime label 恒中文，等于 8 语 UI 的设置在命令面失效。`skills.refresh` 这类「成功回执」连语义都无法被非中文用户读懂。
- 建议：把「命令面人类输出」定义成一个显式边界（`hostCommandText` + 生成 catalog 的单一出口），逐条迁移上述硬编码；`doctor-view` 的 label/home/form 表改成「稳定 id → 生成 catalog key」，渲染时按 host locale 取文（`doctor.ts` 只拿 id，不拿中文串）。同时在 `verify-command-table.mjs` 增加 A 段新规则：除纯数据/路径外，命令 handler 源码里出现 CJK 字面量即红（生成物与注释豁免）。这与平台规则「product-visible strings live in a typed locale dictionary」同向。
- 置信度：高（静态可证：硬编码字符串与已本地化 handler 在同一文件内并存，label 表无 locale 参数）。

#### P1-2 命令面 fallback 双源且漂移：merge 面板手写第二份表，skill-health 的 fallback 指向「无输出」命令

- 位置：`packages/evolution-commands/src/command-fallback.ts:27-44`（声明为 ONE home）、生成物 `packages/evolution-client-kit/src/generated/fallbacks.generated.ts:10-27`；漂移点 A：`packages/evolution-merge-ui/src/client/fallbacks.ts:1-12` + `Panel.ts:14,229`；漂移点 B：`command-fallback.ts:34-36`（skill-health）对照 handler `index.ts:553-560` 与 `index.ts:1022-1025`。
- 证据：
  - `command-fallback.ts:7-8` 注释写「the INSTALL runbook and the client `fallbacks.generated.ts` are generated from it (W7)」，`:27` 起是唯一表；生成物与它逐字一致（已比对）；
  - 但 merge 面板**不消费** `FALLBACKS.merge`（全仓 grep `FALLBACKS` 的消费者只有 `evolution-skill-health/src/client/Panel.ts:208` 和 `evolution-ui/src/panels/history/client/index.ts:90`），而是 import 自己的 `./fallbacks.ts`，内容与生成行完全不同（手写 9 条：scan/pair/pending/pending --expired/skipped/candidates/status/report/doctor；生成行是 `/evolution merge status / pending / approve <id> / report`）。`Panel.ts:229` 再把 `view.commands`（host 下发的 commands 数组）与这份手写表求并集——同一 surface 的「命令面」实际有三处来源；
  - skill-health：`COMMAND_FALLBACKS['skill-health'].command = '/evolution skills refresh / /evolution doctor'`。但面板该 surface 的数据是健康行（`HOST_ROUTES.skillHealth.rows` → `curator.healthView()`），命令面等价物是 `/evolution skills health`（`index.ts:553-560` 调同一个 `healthView()`）；`/evolution skills refresh` 的实现（`index.ts:1022-1025`）只 `ctx.emit('evolution/skills-refresh')` 并返回「已请求重读」，**不输出任何健康读数**。用户按 fallback 执行拿不到面板同款数据；
  - 门禁只钉 key 集合不钉语义：`packages/evolution-commands/tests/command-fallback.spec.ts:21-27` 只断言 `COMMAND_FALLBACK_SURFACES` 与 `HOST_ROUTES` 面的 key 集合相等，没有断言每条 `command` 是可解析的家族命令、也没有断言其 handler 与对应 surface 同服务方法。
- 影响：`command-fallback.ts:1-12` 承诺的「the SAME use case, not a different implementation」在 2/5 面上不成立；平台 connection carrier 缺失（headless host/E-325）时，面板显示的错误恢复指引会把操作者导到一个只清缓存的命令，或导到三份互相不一致的 merge 命令清单。这是降级路径上唯一的自救入口，属于功能错误而非纯债。
- 建议：删掉 `evolution-merge-ui/src/client/fallbacks.ts`，改消费 `FALLBACKS.merge`（host 的 `view.commands` 已下发命令，若要展示 host 命令就只保留它，别与静态表求并集）；`skill-health` 的 fallback 改成 `/evolution skills health`（`doctor` 可作第二条）。把「fallback command 可解析且 handler 与 surface 同源」写进 `command-fallback.spec.ts`：用 `parseSubcommand` + `hostCommandDefForCommand` 解每条 `command` 的首段，并断言 surface↔command id 的显式映射表。
- 置信度：高（fallback 字符串、消费方 import、handler 实现三处均可对照）。

### P2

#### P2-1 命令输出语言与界面语言是两个源，且没有声明这一分叉

- 位置：`packages/evolution-commands/src/host-locale.ts:13-24`；对照平台 rc5 `packages/client/locale/src/client/index.ts:205,324`（`getLocale(): LocaleSnapshot`，`resolveActive` 由浏览器/宿主 bootstrap 推导）、`packages/client/locale/src/client/bootstrap.ts`（native shell 可预置 active）。
- 证据：host 侧只看 settings document 的 `locale.preference`；平台客户端的 active 在 preference 缺省时由浏览器语言/bootstrap 决定。两者没有共享读取口：`settingsPort(ctx).describe(...).find(ns==='locale')` 与平台 `locale.getLocale().active` 不是同一事实来源（前者是持久偏好，后者是解析后的生效值）。
- 影响：浏览器是 en/ja 的用户不设偏好时，UI 与命令输出语言不一致；如果本次修复只把硬编码迁进 catalog 而保留 `resolveHostLocale` 的「无偏好→zh」，P1-1 修完后这个分叉仍在（只是从「全中文」变成「按设置偏好」，仍与 UI 不同）。
- 建议：明确产品口径并在代码里落一处：要么 host 命令跟随平台生效 locale（需要平台在 host 侧暴露 effector，或命令调用时由平台携带 locale 参数——这是平台接缝决定，见「未覆盖」），要么文档写明「命令输出语言只由 settings 偏好决定、默认中文」。无论选哪个，别让两处各自解释「当前语言」。
- 置信度：中高（两处源码均已核对；是否有平台侧既有 locale 传递通道未穷举）。

#### P2-2 settings 面板把「挂载时语言」冻结进两处文案

- 位置：`packages/evolution-ui/src/panels/settings/index.ts:70`（`bindLocale(ctx, NS, dictionaries, language())`）、`:81-100`（`retrievalOperations` 在 apply 时用 `t(...)` 生成字符串）、`:64-69`（`language()` 读 `seam.locale.getLocale?.().active`）。
- 证据：`bindLocale` 的 fallback 字典在调用时按 `fallback`（此处是 apply 时刻的 `language()`）取出并闭包保存（`evolution-client-kit/src/locale.ts:49`），之后 locale seat 注册失败/缺席时永远用挂载时语言兜底；`retrievalOperations` 是不带 t 的普通对象，`describe/set/unset` 的失败文案 `t('retrievalUnavailable')` 在构造时求值成常量（`:83-85`），切语言后不会重算。
- 影响：语言切换后 Retrieval 卡的「不可用」提示仍是旧语言；若 locale seat 晚挂载/拒绝注册，整页 fallback 语言停留在挂载时值。属于用户可感的静默过期文案。
- 建议：`retrievalOperations` 的 message 改成惰性（`message: () => t('retrievalUnavailable')` 或在组件层 t），`bindLocale(..., 'en')` 用固定兜底语言并让 live bind 负责当前语言；`language()` 只在真正需要格式化时调用。
- 置信度：高（代码路径确定；实际触发需 locale seat 失败或切语言，前者是平台壳的边缘形态）。

#### P2-3 插值器两份、缺值语义相反，且 `t` 用的是「静默清空」那份

- 位置：`packages/evolution-client-kit/src/locale.ts:10-13`（`interpolate`：缺值 → `''`）与 `:19-25`（`fillTemplate`：缺值 → 保留 `{slot}`，注释自称「the panel-copy contract (a missing value is a bug to see, not an empty string)」）；`t` 在 `:56-61` 走 `interpolate`。
- 证据：两个函数实现几乎相同但缺失分支相反；`fillTemplate` 被 `evolution-skill-health/src/client/Panel.ts:206`、`evolution-ui/src/panels/settings/messages.ts:10` 等旁路使用，`t` 却是另一套语义。
- 影响：面板文案缺参数时，走 `t` 的槽位静默变空串（用户看到残句，且与注释承诺相反），走 `fill` 的保留占位；同一产品里两种缺值表现，排查时无法靠「界面上还有 `{x}`」发现漏传。
- 建议：删掉 `interpolate`，`t` 统一走 `fillTemplate`；`fillTemplate` 的「保留占位」写进 client-kit README/JSDoc 并加一条 spec 钉住（缺值保留、有值替换、多值替换）。
- 置信度：高（两函数对照 + 调用点 grep）。

#### P2-4 `helpKey` 是死字段，生成 catalog 还有 3 条无法关联 CommandDef 的 summary 行

- 位置：`packages/evolution-commands/src/command-catalog.ts:5`（`CommandDef.helpKey` 唯一声明处）、`host-command-defs.ts:9-37`（29 条全部声明 `helpKey`，如 `help.merge`）、生成表 `generated/host-commands.ts` 只含 `help.header`/`help.unknown`/`help.subcommands`/`help.migrate state` 4 个 help key；catalog `packages/scripts/i18n/catalog/host.commands.json` 里另有 `summary.policy set`、`summary.preset install`、`summary.migrate` 3 行（生成物 `host-commands.ts:256,276` 及同区）在 commands/merge 两个 CommandDef 表里都找不到对应条目；`help.subcommands` 被 `registry.ts:46` 硬编码使用，而 `help.merge` 等 28 个 key 从未被读。
- 证据：全仓 grep `helpKey` 只有接口声明 + 29 条 def 声明，没有任何消费点；帮助输出由 `registry.ts:43-49` 的 `usageLine` + `summaryOf(entryName)` 拼出；`verify-command-table.mjs` A 段只校验 `usageLine`/`summaryOf`/`readOnly`，不校验 `helpKey`，故 `help.merge` 这类不存在的 key 永远不会红。3 条多余 summary 也没有门禁（`verify-command-table.mjs` 不反向检查 catalog 行）。另一方面 `tests/commands.spec.ts:1031-1038` 明确断言 help 文本**不含** `migrate`/`policy set approvalConfirm auto`/`preset install`，说明「这些命令不在 /evolution help 里」是既定口径，而不是漏渲染——于是 catalog 为它们保留 summary 的行为与「无 def」并存，口径本身是分裂的（另两种可能：它们由本镜像外的行动态注册，或已退役未清 catalog）。
- 影响：helpKey 看起来是「帮助文案的权威字段」，但改它不生效；catalog 里 3 条无法关联 def 的行让「命令数 = catalog 行数」之类的口径全部失真（当前 76 key vs 29 def，差集里混着真实 UI 文案、doctor 词条与这批孤儿行），也让后续想用 helpKey/按 catalog 统计命令的人踩空。
- 建议：删除 `helpKey` 字段与 3 条死行（若 policy/preset/migrate 命令确实存在，应把它们作为 CommandDef 收进表并让 helpKey 真正被 `renderHelpText` 消费）；给 `verify-command-table.mjs` 加「每个 def 的 summary/help key 存在且被引用」「catalog 的 summary.* 行必须有 def」两侧断言。
- 置信度：高（grep 与生成器 `gen-host-commands.mjs` 源均可证）。

#### P2-5 client-kit 的 seam 被 workbench-view 再声明一遍，与「one copy prevents drift」自相矛盾

- 位置：`packages/evolution-client-kit/src/workbench-view.ts:23-33`（本地 `WorkbenchSlots`/`WorkbenchSeam`）；对照 `seam.ts:1-7`（注释：keeping one copy prevents the three panels from drifting）与 `seam.ts:40-50`（`SlotsSeat`/`ClientSeam`）、`:34-38`（`LocaleSeat`，`bind` 返回 `(key: string) => string`）。
- 证据：`WorkbenchSlots.register(options: Record<string, unknown>, component: unknown)` 与 `SlotsSeat.register(options: PanelRowOptions | PanelBodyOptions, component: ...)` 形状不同；`WorkbenchSeam.locale.bind` 与 `LocaleSeat.bind` 也不同；`panel.ts:51-69` 用的是另一套 `ctx as unknown as ClientSeam`。实际上 client-kit 内已有三处各自解释槽位/语言座位。
- 影响：平台槽位/语言 seat 签名变化时，编译不会在三处同时报错；HMR 或平台 rc 升级后最坏情况是某一路径静默失配（例如 `label` 变为 thunk、`register` 增加 `priority`）。
- 建议：`workbench-view.ts` 直接复用 `seam.ts` 的 `ClientSeam`/`SlotsSeat`/`LocaleSeat` 类型（它的注释已经承诺了这一点）；把 `records` 型的 options 参数收敛成 seam 里的联合类型。
- 置信度：高（纯类型/声明层面的事实）。

#### P2-6 平台菜单 row 在模块求值时一次性读取，缺失则永久不可用；读取失败被吞成 `undefined`

- 位置：`packages/evolution-client-kit/src/presentation/action-menu.ts:75-83`（`PLATFORM_MENU = (() => { try { const row = platformUiModule(); ... } catch { return undefined } })()`）、`platform-ui.ts:22-29`（`clientRequire()?.(PLATFORM_UI_MODULE)`，`typeof row === 'object'` 否则 undefined，整体 try/catch 吞掉）。
- 证据：模块顶层的 IIFE 只在 bundle 首次求值时跑一次；`clientRequire()` 依赖 loader 注入的 `__dshClientRequire`（`platform-ui.ts:14,17-18`），若该 binding 尚未就绪或平台模块行被重命名，`PLATFORM_MENU` 被永久定格为 undefined。消费方 `evolution-merge-ui/src/client/Panel.ts:5,259,308-314` 有自绘 fallback（用 `menu` 本地事件实现），所以菜单不会消失，但会悄悄降级成与平台风格不一致的自绘菜单，且没有任何日志。
- 影响：平台 primitives 行改名/延迟 materialize（HMR、模块图顺序变化）时，merge 面板菜单静默换实现；其他未来消费方若没写 fallback 就直接失去菜单入口。属于家族缺陷模式里的「静默降级」。
- 建议：把 row 读取移到 apply 期（并在失败时 `ctx.logger.warn` 一次，声明 `menu=fallback` 测量通道），或改成惰性函数 `platformMenu(): MenuPrimitives | undefined` 由渲染期调用（行已存在时 O(1) 查表）；不要用模块级常量承载「可晚到」的平台能力（平台 client 规则：可选服务用 `ctx.get`，不要构造期字段化）。
- 置信度：中高（机制确定；是否真会在该 bundle 里晚到未实测）。

#### P2-7 merge 队列切 tab/切回时直接用缓存，不校验、不静默刷新

- 位置：`packages/evolution-merge-ui/src/client/MergeStore.ts:174-192`（`select`/`toggleExpired`：命中 `cache` 就直接展示，不刷新）、`:99-110`（`start()` 在重挂载时 `refresh()`，说明作者知道缓存过期问题）、`Panel.ts:216-221`（只在 window focus / visibilitychange 时 `store.refresh()`）。
- 证据：`select()` 里 `const current = cached ?? loadingQueue()`；仅当 `cached === undefined` 才 `loadQueue`。同一面板内切走再切回、或别的会话/CLI 在两次切换之间决策了行，队列显示旧数据，直到窗口失焦再回来或点刷新。`start()` 特意「a remount must re-read」的处理在 tab 切换路径上不存在。
- 影响：多客户端（用户环境本来就常有 web + 桌面两面）时，merge 队列会出现「已批准的行仍在 pending」的视觉脏数据；决定的动作会重新报错，但列表本身误导。
- 建议：cache 条目加 `at` 时间戳，`select` 命中且超过 N 秒时后台刷新（保留旧行 + `refreshing`，与 `loadQueue` 现有 keepRows 逻辑一致）；或每次 `select` 都发一次静默 `loadQueue`，用现有 token 做丢弃。
- 置信度：中高（代码路径确定；是否可接受取决于产品对「切 tab 即时性」的容忍度）。

### P3

#### P3-1 `command-fallback.ts` 注释与自身面数矛盾

- 位置：`packages/evolution-commands/src/command-fallback.ts:8`（「a spec pins its key set to HOST_ROUTES' four surfaces」）对照 `:20-21`（「The five Host surfaces」）与 `:47`（5 项）、`tests/command-fallback.spec.ts:4`（也写 five）。
- 影响：读文档的人会把「4」当真去核对；属局部文档债。
- 建议：改成五，或删掉数字只保留「key set = HOST_ROUTES」这句。
- 置信度：高。

#### P3-2 fallback 里的平台 CLI 形态 `dsh --json /evolution doctor` 全仓仅此一处，无消费者/无门禁验证

- 位置：`packages/evolution-commands/src/command-fallback.ts:42`；生成物 `fallbacks.generated.ts:25`。
- 证据：全仓 grep `dsh --json` 只命中生成物与 home 表；`tests/command-fallback.spec.ts` 只比较 key 集合；`doctor` surface 的客户端消费方是 `DiagnosticsCard`，未见渲染/执行 platformCli 的路径。
- 影响：这是给操作者的命令行指引，若平台 CLI 实际形态不同（例如需要 `dsh --json "/evolution doctor"` 或该命令只存在于会话内），文档面会误导；由于没有消费者，也没人会发现。
- 建议：要么给它一个真实消费者（诊断卡片的错误块渲染 platformCli 并支持复制），要么在 spec 里至少断言它由某处文档/runbook 消费；否则删掉。
- 置信度：中（形态是否有效未在平台源码里找到对应入口）。

#### P3-3 解析器只对首 token 小写，与「大小写不敏感」的注释口径不符

- 位置：`packages/evolution-commands/src/parse.ts:9`（注释「matches the subcommand name case-insensitively」）、`:86`（`first.toLowerCase()`）、`:92-100`（其余 token 原样保留）；二级匹配 `host-command-defs.ts:44` 用 `===` 精确比较第二 token。
- 证据：`/evolution Skill UNDO x` 的首 token 被小写成 `skill`，第二个 positional `UNDO` 与 def 的 `undo` 不相等 → 落不到 `skill.undo`；用户看到的是未知子命令类的错误而不是直观提示。
- 影响：小；但注释给出的是比实现更强的承诺（`parse.ts` 自身文档在讲「一个解析器」时被当成权威）。
- 建议：要么把二级/三级 word 比较也小写化（`skill undo` 全小写是命令名，值参数保持原样即可；只需在匹配时对 def.words 比较前 lower 两侧），要么把注释改成「首 token 大小写不敏感」。
- 置信度：高（代码对照；实际用户是否大写输入未知）。

#### P3-4 `bindLocale` 每次翻译都重新 `bind(namespace)`

- 位置：`packages/evolution-client-kit/src/locale.ts:50-53`：`lookup` 内 `seam.locale.bind(namespace)(key)`；对照平台 `locale/src/client/index.ts:459-471`（`bind` 每次返回读 snapshot 的新函数）。
- 影响：每个面板每次渲染的每个文案都新建一个闭包 + 走一次 fallbackChain 组装；量级不大（文案数十条），但属于渲染热路径的可避免分配，也让「一次绑定=一个稳定 t」的语义不再成立（`label` 同理）。
- 建议：在 `bindLocale` 里把 `bind` 结果缓存为局部 `bound`，仅在 register 成功/active 变化时更新（或直接依赖平台 `bind` 返回函数读 active 的语义，注册成功后绑定一次即可，因为平台 bind 已经「reads the active locale at call time」）。
- 置信度：高（实现对照；性能影响定性）。

#### P3-5 `evolution-host` 在本审计范围内几乎无客户端/命令代码可审：运行时入口是空模块，实质在 `cordis.patch.yml` 装配

- 位置：`packages/evolution-host/src/index.ts:1-8`（注释自述「The package's substance is its YAML composition files declared through the package manifest; this module carries no runtime API」，正文 `export {}`），装配在 `packages/evolution-host/cordis.patch.yml`（manifest `dsh.bundle.patch` 指向它）。`packages/evolution-merge-ui/src/index.ts:1-8` 的 host 半同样是「registers nothing」的占位。
- 影响：本报告（client/命令面）对 `evolution-host` 只剩 `tests/client-seats.*`、`dependency-closure.*` 这类装配门禁可审，客户端/命令语义全部落在被它装配的包与 patch 文件里；装配清单与 patch 行（disabled/enabled、注入顺序）在本轮无人逐行对照，是这次审计覆盖的一个空洞。建议后续把 `cordis.patch.yml`/bundle 依赖表纳入 06-platform-seam 或 07-architecture-debt 的范围。
- 置信度：高（文件与 manifest 事实）。

## 更优实现空间

1. **命令输出统一出口**：把 `HOST_COMMANDS` 从「summary/doctor 词条表」升级为「命令输出词条表」，所有 handler 返回 `{ key, values }` 或直接 `hostCommandText(...)`；`verify-command-table.mjs` 对 handler 源码做 CJK 字面量扫描（豁免生成物/注释）。这会把 P1-1 从「逐条补」变成「门禁防回退」，也是家族熟悉的「一条断言管一类」的做法。
2. **命令面 fallback 进入门禁**：一条 spec 断言每个 `COMMAND_FALLBACKS[surface].command` 可被 `parseSubcommand`+`hostCommandDefForCommand` 解析，另一条断言 surface ↔ command id 的白名单；merge 面板删掉手写表后，这条断言自然覆盖 merge。这样「生成表与运行时 handler 同源」是买得到的，而不是靠注释承诺。
3. **locale/语言状态一个源**：客户端已有一个 `locale` 服务（`register/bind/getLocale`）。client-kit 不必自造 fallback 语言与 `bind` 包装，直接复用平台 seat 的类型与语义（`bind` 已经每次读 active）。P2-2/P2-3/P3-4 是同一个「中间层自造语言状态」的三种表现，收敛成一层后一起消失。
4. **UI 状态机复用**：`MergeStore` 的 token/keepRows/blocked 模式与 `pending-state.ts` 的三态纯函数已经是好模式。可以抽一个 client-kit 级 `createKeyedReader<T>`（token + cache + refreshing + blocked）给 merge/history/settings 三处共用，替换各自手写的 `useState` 竞态；这也让 P2-7 的「缓存何时算脏」只有一个策略点。
5. **诊断 route 的「预算 vs 实测 19-37s」**：`diagnostics-route.ts:26-31` 注释自认 timeout 60s 与实测 19-37s 的关系，并提到「can drop to 5 s once the second form derivation is removed (audit F9, tracked under G3)」。这属于已登记的技术债，建议把「第二次 form 推导」列为独立项（与本报告 P1-1 无耦合，但同一个 doctor 面）。

## 架构判断

- **命令侧**：单表驱动 + 双向门禁的骨架是对的，也是家族里最「一个事实源」的部分。真正的债不是结构，而是**出口不统一**（P1-1）与**fallback 的第二事实源**（P1-2）；这两处都属于「契约在注释里成立、在代码里半成立」，靠门禁可收敛。
- **UI 侧**：状态管理质量高于预期（三处 store 都处理了竞态/降级/dispose），问题集中在**初始化期冻结**：apply 时求值的语言、模块求值时读的平台 row、构造时拼的文案对象。这正好对应家族已知缺陷模式「可选服务在构造时字段化」的客户端变体；建议的修法也一致：改成使用期 resolver + 失败时声明降级通道（日志/metrics）。
- **client-kit 的定位**：目前是「类型 + 注册 + 少量工具」的薄层，方向正确；但它同时在 seam、interpolator、platform row、fallback 四处各复制了一份平台/命令面语义，导致「薄层」变成了第二个不一致来源。client-kit 的目标应该是「把平台 seat 的未稳定形状集中在一处」，而不是重新定义它。若平台 rc 升级（slots/locale/commands 三处都在演进），这四处复制会同步放大成本。
- **evolution-host 与 merge-ui host 半**：都是 7-8 行占位，说明这两个包目前只是「Loader 行的壳」。审计价值在 bundle 装配，不在包内，建议下次把组装面（cordis.patch.yml、bundle 依赖表）单独立项。

## 未覆盖

- **未运行任何测试/浏览器**：本报告结论均为静态走读 + 平台源码对照；P1-1/P1-2 的运行时表现（英文 UI 下的命令输出、fallback 指引的实际可执行性）需真机验证。
- **未逐行审的历史/设置子组件**：`evolution-ui` 的 `StatsPage.ts`（29KB）、`ParamCard.ts`（25KB）、`PendingCard.ts`（20KB）、`styles.ts`（36KB 合计）、`history/client/Workbench.ts`/`document.ts`/`markdown.ts`、`skill-history` 生成 `messages.ts`（169KB 类型）只做了检索级检查（错误分支、aria、locale 使用），没有逐分支走读；a11y 只抽查了 merge 面板的 `role=alert/dialog`/`aria-modal` 与 settings 的既有 spec 名（`settings-u7-a11y`），未做真实读屏/焦点序验证。
- **生成器与门禁的完整清单**：`packages/scripts` 有 ~120 个脚本，只读了 `gen-host-commands.mjs`、`verify-command-table.mjs`、`gen-client-seam.mjs`（后者见注释与生成物）与相关 spec；`verify-i18n.mjs`、`verify-client-ui-i18n.mjs`、`verify-client-seats.mjs`、`verify-client-tokens.mjs` 的实际断言未逐条读，因此「哪些债已经被门禁覆盖」可能低估。
- **平台侧全量对照**：只对 `ui-slots`（类型契约）、`locale`（client service）、`ui-settings` 的 slot 声明、`client/AGENTS.md` 规则做了比对；`connection` 的 E-325 载体语义、`ui-commands` 的命令注册 API、`ui-layout` 的 main keyed 契约没有逐行读，因此「命令/按钮/路由同源」的覆盖只到历史面板与 merge 面板的程度。
- **`evolution-client-kit` 生成 i18n 的 8 语完整性**：确认了生成表 key 集合与 catalog 一致、每 key 8 locale（生成器 `gen-host-commands.mjs:16-24` 缺翻译时静默填 base，`--strict` 才炸），但**没有逐 locale 校验翻译质量/是否残留英文占位**；`gen-host-commands.mjs` 的静默填补在 `--strict` 未进默认门禁时属于「翻译缺失静默降级」风险（未单独列为 finding，因未见发布门禁是否带 `--strict`，见 06/07 报告）。
- **真实端到端**：`FALLBACKS` 在 connection carrier 缺失时的真实渲染路径、`MergeStore` 多客户端 stale 的具体窗口、`PLATFORM_MENU` 在该 bundle 的 module table 时序，均需运行时证据（HMR/双客户端场景）才能从「中高置信度」升级为「实测」。
