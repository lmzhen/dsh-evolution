# WP10 G08 前置：真实 tsc -b 编译恢复

## 新信息

ci-overlay 已用当前仓库源码刷新 g4-build overlay；build-lib 在 `tsc -b evolution evolution-all evolution-host --force` 失败，共39项诊断。此前 Node 直接 type-stripping 跑单测不检查类型，因此这些错误长期不可见，也会阻塞 G08 真正打包。

## 原则

- 不关闭 strict/exactOptionalPropertyTypes，不排除文件，不 cast 成 any 掩盖。
- HomeRunPort 类型缺失 get/heartbeat、StatePlan 缺 finishRun、MergeDecisionOptions 缺 operatorSessionVerified 等，应按真实运行时使用面补接口，删除过时 UI 写入端引用。
- 清理 exactOptionalPropertyTypes 的显式 undefined 写入：用条件 spread 或 `| undefined` 仅当真实允许；类字段清理用 delete 或声明允许 undefined。
- 删除未使用 import/类型；client 枚举映射按真实错误码/状态 union 收窄。
- 外部依赖 yaml/minisearch：先核对实际运行时依赖与 overlay node_modules 来源，缺依赖则安装/正确声明；不得手写假模块。

## 验收

反复 build-lib 至 tsc -b 与打包全通过；随后真实 prepare-release/verify-release-artifacts（若环境具备）记录 G08 结果；失败继续记录真实原因。不得发布。
