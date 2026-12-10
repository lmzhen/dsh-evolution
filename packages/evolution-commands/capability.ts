// C1 capability contract: entries mirror bundle rows; generated inject is the runtime form.
export default {
  name: 'commands',
  entries: {
    'evolution-commands': {
      requires: [],
      optional: {
        'commands': { policy: 'optional-degraded', reason: 'commands is an optional probe in this row', severity: 'info' },
        'evolutionActivationReady': { policy: 'optional-degraded', reason: 'evolutionActivationReady is an optional probe in this row', severity: 'info' },
        'evolutionApproval': { policy: 'optional-degraded', reason: 'evolutionApproval is an optional probe in this row', severity: 'info' },
        'evolutionCurator': { policy: 'optional-degraded', reason: 'evolutionCurator is an optional probe in this row', severity: 'info' },
        'evolutionIo': { policy: 'optional-degraded', reason: 'evolutionIo is an optional probe in this row', severity: 'warning' },
        'evolutionMemoryBudget': { policy: 'optional-degraded', reason: 'evolutionMemoryBudget is an optional probe in this row', severity: 'info' },
        'evolutionPolicy': { policy: 'optional-degraded', reason: 'evolutionPolicy is an optional probe in this row', severity: 'info' },
        'evolutionReplay': { policy: 'optional-degraded', reason: 'evolutionReplay is an optional probe in this row', severity: 'info' },
        'evolutionState': { policy: 'optional-degraded', reason: 'evolutionState is an optional probe in this row', severity: 'info' },
        'evolutionStore': { policy: 'optional-degraded', reason: 'evolutionStore is an optional probe in this row', severity: 'info' },
        'profileContext': { policy: 'optional-degraded', reason: 'profileContext is an optional probe in this row', severity: 'info' },
        'settings': { policy: 'optional-degraded', reason: 'settings is an optional probe in this row', severity: 'info' },
      },
      provides: [],
      consumes: {
      },
      emits: ['evolution/skills-refresh'],
      clientSeats: [],
    },
  },
}
