// C1 capability contract: entries mirror bundle rows; generated inject is the runtime form.
export default {
  name: 'approval',
  entries: {
    'evolution-approval': {
      requires: ['evolutionState'],
      optional: {
        'approval': { policy: 'optional-degraded', reason: 'approval is an optional probe in this row', severity: 'info' },
        'evolutionIo': { policy: 'optional-degraded', reason: 'evolutionIo is an optional probe in this row', severity: 'warning' },
        'evolutionMutationAuthority': { policy: 'optional-degraded', reason: 'evolutionMutationAuthority is an optional probe in this row', severity: 'info' },
        'settings': { policy: 'optional-degraded', reason: 'settings is an optional probe in this row', severity: 'info' },
      },
      provides: ['evolutionApproval'],
      consumes: {
      },
      emits: [],
      clientSeats: [],
    },
  },
}
