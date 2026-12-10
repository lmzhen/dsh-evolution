// C1 capability contract: entries mirror bundle rows; generated inject is the runtime form.
export default {
  name: 'curator',
  entries: {
    'evolution-curator': {
      requires: ['evolutionActivationReady', 'evolutionIo'],
      optional: {
        'evolutionMutationAuthority': { policy: 'optional-degraded', reason: 'evolutionMutationAuthority is an optional probe in this row', severity: 'info' },
        'evolutionPolicy': { policy: 'optional-degraded', reason: 'evolutionPolicy is an optional probe in this row', severity: 'info' },
        'evolutionState': { policy: 'optional-degraded', reason: 'evolutionState is an optional probe in this row', severity: 'info' },
        'settings': { policy: 'optional-degraded', reason: 'settings is an optional probe in this row', severity: 'info' },
      },
      provides: ['evolutionCurator'],
      consumes: {
        'internal/config': { mode: 'waterfall', policy: 'advisory' },
      },
      emits: [],
      clientSeats: [],
    },
  },
}
