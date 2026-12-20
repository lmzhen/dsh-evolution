# S2 单点 UI-07 设计：补齐服务端真实枚举的八语本地化键

- 输入：`06 UI-07（P2）`：PARAM_CATALOG 53 条 applies='none' 回退 humanize 英文 None；curator route 产出 plan kind stale/reactivate 无 key；merge.stage.verify 缺失。
- 修改（客户端 i18n 目录，每键提供 zh/en/ja/es/fr/de/ru/pt 八语）：
  - `catalog.diagnostics.ts` 新增 `params.applies.none`（不适用/Not applicable/該当なし/No aplica/Sans objet/Nicht anwendbar/Не применимо/Não se aplica）
  - `catalog.ops.ts` 新增 `curator.plan.kind.stale`（过期/Stale/未使用/Obsoleto/Inactif/Veraltet/Устарел/Obsoleto）与 `curator.plan.kind.reactivate`（重新启用/Reactivate/再有効化/Reactivar/Réactiver/Reaktivieren/Повторно активировать/Reativar）
  - `catalog.legacy.ts` 新增 `merge.stage.verify`（校验/Verify/検証/Verificar/Vérifier/Prüfen/Verificar/Проверка）
- 现有 tryKey 查找顺序不变：已知协议值现在命中本地化键，不再回退 humanize；未知值仍 fallback（未知协议词不当已知值呈现）。
- 验证：全量现有 i18n/catalog 键测试通过；全量 580 pass；budget；PROGRESS S2 12/12 全完成。
