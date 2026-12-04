/**
 * Browser-safe stats table model.
 *
 * The functions live in core's pure `table-model` subpath (types only, no runtime
 * imports); the client build bundles that one module instead of externalizing it,
 * so host and browser share ONE ordering/filter implementation (G06/C2b-05).
 *
 * @module @deepseek-ai/dsh-evolution-ui/panels/history/client
 */
export {
  needsAttention,
  verdictRank,
  sortValue,
  compareSkillStats as compareRows,
  sortSkillStats as sortRows,
  filterSkillStats as filterRows,
} from '@deepseek-ai/dsh-evolution-core/table-model'
