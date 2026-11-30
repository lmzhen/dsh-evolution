# GitHub all 形态 DSH 插件调研（2026-11-30）

- 目的：修正此前按 `dsh-plugin-atlas` 排行榜抽检的偏差，重新找真实高 Star 的 all 形态/整合包项目，判断哪些做法可借鉴、哪些引用上游规范。
- 方法：GitHub API 仓库搜索 + `repos/{owner}/{repo}` 星数 + README/package.json 原文；不采信 atlas 的异常数字（其 Top 榜含 467k/283k 等不可信值）。

## 1. 真实项目

Star 为 2026-11-30 GitHub API 实测。

| 项目 | Star | 形态 | 做法 |
|---|---:|---|---|
| [ADWMC/helm-d](https://github.com/ADWMC/helm-d) | 1585 | 单产品多 bundle + preset | 9 bundle + 1 preset；固定版本 tgz；按 DSH cohort 适配；不改宿主二进制，只走 Cordis 钩子 |
| [Ebony-Vinyl/EAC-Pack](https://github.com/Ebony-Vinyl/EAC-Pack) | 1409 | suite + 资产包 | 一个 suite 入口 + 固定版本 `eac-plugin-suite-assets`；SHA256 清单；资源落 `$DSH_HOME/eac-plugin-suite/resources/<sha256>`；无 postinstall 下载 |
| [hyzyn/dsh-plugin-kit](https://github.com/hyzyn/dsh-plugin-kit) | 70 | pnpm monorepo 全家桶 | 1 共享库 + 11 插件 + `@hyzyn/dsh-all` 聚合包；根包也是 bundle；聚合清单生成；警告重复挂载 |
| [2026heshao/dsh-armory](https://github.com/2026heshao/dsh-armory) | 147 | 单产品 all-in-one 面板 | MCP/技能/专家/市场一块面板；禁止手工再插 patch；peer 覆盖多版 Cordis；固定 tag 不跨版本 |
| [gulagala001/oh-my-dsh](https://github.com/gulagala001/oh-my-dsh) | 53 | 单产品整合工作台 | 固定 release tarball + SHA256SUMS；必须匹配对应 DSH 版本；保留原 profile/数据；可选组件失败时基础对话可用 |
| [lili-luo/dsh-plugin-bundle](https://github.com/lili-luo/dsh-plugin-bundle) | 356 | monorepo 子目录 | 每个插件独立子目录，`path:` 单独安装；不是真正 all 聚合包 |

高 Star 的 `awesome-dsh-plugin`（25.8k）、`dsh-market`（13.8k）、`dsh-web`（10.7k）是目录/市场/聚合生态，不是 all 形态包，不能作为“all 包实现”样本。

## 2. 上游规范（官方文档）

- bundle 与 profile 是两种 manifest；bundle 声明 `dsh.bundle.patch`，profile 声明 `dsh.profile.bundles`；**没有东西同时是两者**。
- 组合包用 `engines.dsh` SemVer 范围声明兼容的 DSH 版本；安装和 profile 启动会拒绝不满足范围的包。没有 `engines.dsh` 时，平台改查 `@deepseek-ai/dsh*` peer 依赖范围。
- 官方不要求中心商店；发现主要靠 GitHub Topic `dsh-plugin`、npm 元数据、社区目录；DSH 仍处 developer preview，会有破坏性变更，外部插件应锁定已验证 RC 并做真实安装冒烟。
- 预构建 npm/tarball 是最稳的安装方式；git 安装需要作者 `prepare` 脚本，且 pnpm ≥10 需要用户对构建授权，等于允许安装期执行代码。
- 来源：
  - [官方《打包与安装插件》](https://github.com/deepseek-ai/deepseek-harness/blob/master/docs/user/develop/basic/publish.zh.md)
  - [官方插件要求与曝光方式（社区整理）](https://github.com/Srien11/dsh-sidecar/blob/f117975a291550a3d0c193f8e7c7174e73b1d68f/docs/research/official-plugin-requirements.md)

## 3. 可借鉴 / 不借鉴

### 借鉴

1. **`engines.dsh`**：源包必须有；`prepare-release` 虽会注入，但本地/开发安装不会 gate。
2. **固定版本**：安装写死 npm 版本或带 `vX.Y.Z` 的 tarball；不用 `latest`；git 安装锁 commit。
3. **旧新不可并行警告**：新包与旧 family 都注册 `evolution` 命令/tool/route，重复挂载会失败；文档和 UI 都要说。
4. **能力面披露**：all 形态是工具/写入面的并集；必须列出注册的 tool、写入目录、不会写的目录，避免“装上就全开”。
5. **命名空间隔离**：数据/API 用自己的前缀（`$DSH_HOME/<product>`、`/api/<product>/*`），迁移只读旧目录。
6. **固定资产/摘要**：EAC 的 SHA256 清单适用于外部二进制资产；本项目 skills 是 UTF-8 文本、对象有哈希链，不需要另加资产包，但“无 postinstall、无静默 fallback”原则可保留。

### 不借鉴

1. **monorepo 聚合依赖**（hyzyn/EAC 的 11–61 子包）：会把单产品包重新拆成多包版本矩阵，回到旧 family 的重复挂载问题。
2. **资产包 + `bundleDependencies`**：本项目不做二进制技能资产，技能文本进对象存储；额外资产层只会增加第二事实源。
3. **根包 + `dsh-all` 双入口**：hyzyn 自己都要警告重复挂载；保持单入口。
4. **自动更新/检查网络**：不属于核心产品路径，先不做。

## 4. 对 @lmzhen/dsh-evolution 的差距

- `package.json` 原先没有 `engines.dsh`；本轮补 `>=0.2.2-rc.5 <0.3.0`。
- `@deepseek-ai/dsh-atomic-write` 原为 `^0.2.2-rc.5`，本轮改精确 `0.2.2-rc.5`。
- README 原无“旧新不可并行 / 工具与写入面并集”；本轮补。
- 设置页原只显示技能列表；本轮补安装面说明（工具、写入目录、旧版冲突）。
- 22 个 tool 仍默认全注册；是否做分组开关属于产品默认行为变更，未在本轮动。

## 5. 结论

- all 形态真实高 Star 项目主要有两条路线：**单产品多 bundle**（helm-d/armory/OMD）和 **aggregate 聚合包**（EAC/hyzyn）。
- 我们属于第一条；应学习其固定版本、兼容 gate、命名空间、能力披露，而不是学 aggregate 的多包依赖。
- 上游规范是真实存在且被认真项目引用的，不是社区自创；但很多项目只做到一部分（例如 helm/EAC 只声明 Node engines，没有 `engines.dsh`），不能照单全收。
