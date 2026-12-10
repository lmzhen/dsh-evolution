// C1 capability contract: entries mirror bundle rows; generated inject is the runtime form.
export default {
  name: 'merge',
  entries: {
    'evolution-merge': {
      requires: [],
      optional: {
        'commands': { policy: 'optional-degraded', reason: 'commands is an optional probe in this row', severity: 'info' },
        'credentials': { policy: 'optional-degraded', reason: 'credentials is an optional probe in this row', severity: 'info' },
        'evolutionActivationReady': { policy: 'optional-degraded', reason: 'evolutionActivationReady is an optional probe in this row', severity: 'info' },
        'evolutionIo': { policy: 'optional-degraded', reason: 'evolutionIo is an optional probe in this row', severity: 'warning' },
        'settings': { policy: 'optional-degraded', reason: 'settings is an optional probe in this row', severity: 'info' },
        'tools': { policy: 'optional-degraded', reason: 'tools is an optional probe in this row', severity: 'info' },
      },
      provides: [],
      consumes: {
        'evolution/skill-mutated': { mode: 'emit', policy: 'advisory' },
      },
      emits: [],
      clientSeats: [],
    },
  },
}
