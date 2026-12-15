/** Frozen limits (24 §5 S10 / E3). One source of truth for kernel, tests and gates. */
export const LIMITS = {
  /** Decoded bytes of a single content version (8 MiB). */
  maxContentBytes: 8 * 1024 * 1024,
  /** JSON UTF-8 bytes of a serialized TxPlan (16 MiB; includes base64 inflation). */
  maxPlanBytes: 16 * 1024 * 1024,
  /** UTF-8 bytes of a single event payload. */
  maxEventPayloadBytes: 64 * 1024,
  /** Events per A/B transaction. */
  maxEventsPerTx: 64,
  /** UTF-8 bytes of a single meta value. */
  maxMetaValueBytes: 256 * 1024,
  /** UTF-8 bytes of run.result_json. */
  maxRunResultBytes: 256 * 1024,
  /** External sync items processed per call. */
  maxItemsPerSync: 200,
  /** Default page size for proposal listings. */
  maxProposalPage: 50,
} as const
