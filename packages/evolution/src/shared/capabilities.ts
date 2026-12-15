/**
 * Evolution 1.0 capability manifest: the runtime data source for gen.mjs (24 locale JSON + 2 bundle patches).
 * Erasable TypeScript only (no enums/namespaces/parameter properties) so gen.mjs can import it under Node >= 24.
 * Rows are data only (id / install forms / config defaults / tools); package module names are derived by the
 * generator, so this shared module stays free of package-scope literals and imports nothing.
 */
export const LOCALES = ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt'] as const
export const ROWS = [
  { id: 'runtime', install: ['all', 'host'], config: { commands: { enabled: true } } },
  { id: 'memory', install: ['all', 'host'], config: { files: { enabled: true } }, hostConfig: { modelTool: false }, allConfig: { modelTool: true }, tools: ['memory'] },
  { id: 'skills', install: ['all', 'host'], config: { usage: { enabled: true, sessionScoped: true } }, hostConfig: { catalog: { enabled: false } }, allConfig: { catalog: { enabled: true } } },
  { id: 'skill-authoring', install: ['all'], tools: ['skill_manage'] },
  { id: 'skill-search', install: ['all'], config: { searchEnabled: true, mode: 'off' }, tools: ['skill_search'] },
  { id: 'skill-health', install: ['all'], disabled: true },
  { id: 'review', install: ['all', 'host'], config: { sessionScoped: true, reviewMode: 'aux', reviewEnabled: true, analyzers: { threat: { enabled: true }, feedback: { enabled: true }, learningGraph: { enabled: true }, replay: { enabled: true } }, activity: { enabled: true } } },
  { id: 'evolution-approval', install: ['all', 'host'], config: { enabled: false, stageForeground: true } },
  { id: 'curator', install: ['all', 'host'], config: { enabled: true } },
  { id: 'merge', install: ['all', 'host'], tools: ['merge_stage'] },
  { id: 'maintenance', install: ['all', 'host'], tools: ['maintenance_probe'] },
  { id: 'ui', install: ['all'], config: { mergePanel: { enabled: true } } },
] as const
/** Plugin-page display copy for the 3 packages in 8 locales (title/description only; plain wording). */
export const META = {
  evolution: {
    zh: { title: '能力进化运行时', description: '记忆、技能库、自审、审批、整理、合并与维护的运行内核；具体能力由 all 或 host 安装包挂载。' }, en: { title: 'Capability evolution runtime', description: 'Runtime for memory, skills, review, approval, curator, merge and maintenance; the all and host bundles mount its rows.' },
    ja: { title: '能力進化ランタイム', description: 'メモリ、スキル、レビュー、承認、整理、マージ、メンテナンスの実行基盤。all / host バンドルが行をマウントする。' }, es: { title: 'Entorno de ejecución de evolución de capacidades', description: 'Base de ejecución para memoria, skills, revisión, aprobación, curación, merge y mantenimiento; los bundles all y host montan sus filas.' },
    fr: { title: 'Runtime d’évolution des capacités', description: 'Base d’exécution pour la mémoire, les skills, la revue, l’approbation, le curateur, la fusion et la maintenance ; les bundles all et host montent ses lignes.' }, de: { title: 'Laufzeitumgebung für Fähigkeitsentwicklung', description: 'Laufzeit für Gedächtnis, Skills, Review, Freigabe, Kurator, Zusammenführen und Wartung; die Bundles all und host binden ihre Zeilen ein.' },
    ru: { title: 'Среда выполнения развития возможностей', description: 'Основа для памяти, навыков, обзора, подтверждения, куратора, объединения и обслуживания; пакеты all и host подключают её строки.' }, pt: { title: 'Ambiente de execução da evolução de capacidades', description: 'Base para memória, skills, revisão, aprovação, curadoria, merge e manutenção; os bundles all e host montam suas linhas.' },
  },
  'evolution-all': {
    zh: { title: '能力进化插件', description: '完整安装：记忆、技能库、技能编写与搜索、自审、审批、整理、合并、维护和工作台界面。' }, en: { title: 'Capability evolution plugin', description: 'Full install: memory, skill library, skill authoring and search, self-review, approval, curator, merge, maintenance and the workbench UI.' },
    ja: { title: '能力進化プラグイン', description: 'フル構成：メモリ、スキルライブラリ、スキルの作成と検索、自己レビュー、承認、整理、マージ、メンテナンス、ワークベンチ UI。' }, es: { title: 'Plugin de evolución de capacidades', description: 'Instalación completa: memoria, biblioteca de skills, edición y búsqueda de skills, revisión propia, aprobación, curaduría, merge, mantenimiento y la interfaz del workbench.' },
    fr: { title: 'Plugin d’évolution des capacités', description: 'Installation complète : mémoire, bibliothèque de skills, création et recherche de skills, auto-revue, approbation, curateur, fusion, maintenance et interface workbench.' }, de: { title: 'Plugin für Fähigkeitsentwicklung', description: 'Vollinstallation: Gedächtnis, Skill-Bibliothek, Skill-Authoring und -Suche, Selbst-Review, Freigabe, Kurator, Zusammenführen, Wartung und Workbench-Oberfläche.' },
    ru: { title: 'Плагин развития возможностей', description: 'Полная установка: память, библиотека навыков, создание и поиск навыков, обзор своей работы, подтверждение, куратор, объединение, обслуживание и интерфейс workbench.' }, pt: { title: 'Plugin de evolução de capacidades', description: 'Instalação completa: memória, biblioteca de skills, criação e busca de skills, autorrevisão, aprovação, curadoria, merge, manutenção e a interface do workbench.' },
  },
  'evolution-host': {
    zh: { title: '只做自动化', description: '更轻的装法：保留记忆、技能库与后台自动流程，不挂模型工具和工作台界面；它得单独用。' }, en: { title: 'Automation only', description: 'A lighter install: memory, skill library and background automation without model-facing tools or the workbench UI; use it on its own.' },
    ja: { title: '自動化のみ', description: '軽い構成：メモリ、スキルライブラリ、バックグラウンドの自動処理だけを載せ、モデル向けツールとワークベンチ UI は載せない。単体で使う。' }, es: { title: 'Solo automatización', description: 'Instalación ligera: memoria, biblioteca de skills y automatización en segundo plano, sin herramientas para el modelo ni la interfaz del workbench; úsala sola.' },
    fr: { title: 'Automatisation seule', description: 'Installation allégée : mémoire, bibliothèque de skills et automatisation en arrière-plan, sans outils exposés au modèle ni interface workbench ; à utiliser seule.' }, de: { title: 'Nur Automatik', description: 'Leichtere Installation: Gedächtnis, Skill-Bibliothek und Hintergrundautomatik ohne modellseitige Werkzeuge und ohne Workbench-Oberfläche; allein verwenden.' },
    ru: { title: 'Только автоматика', description: 'Облегчённая установка: память, библиотека навыков и фоновая автоматика без инструментов для модели и интерфейса workbench; ставится отдельно.' }, pt: { title: 'Só automação', description: 'Instalação leve: memória, biblioteca de skills e automação em segundo plano, sem ferramentas para o modelo nem a interface do workbench; use só esta.' },
  },
} as const
