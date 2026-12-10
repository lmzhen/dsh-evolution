// C1 capability contract: entries mirror bundle rows; generated inject is the runtime form.
export default {
  name: 'memory',
  entries: {
    'memory': {
      requires: [],
      optional: {
      },
      provides: ['memory'],
      consumes: {
      },
      emits: ['evolution/memory-applied', 'evolution/memory-provider-registered'],
      clientSeats: [],
    },
    'memory-files': {
      requires: ['evolutionActivationReady', 'evolutionIo', 'memory'],
      optional: {
        'evolutionPolicy': { policy: 'optional-degraded', reason: 'evolutionPolicy is an optional probe in this row', severity: 'info' },
      },
      provides: ['evolutionMemoryBudget'],
      consumes: {
      },
      emits: ['evolution/memory-applied', 'evolution/memory-provider-registered'],
      clientSeats: [],
    },
    'tool-memory': {
      requires: ['memory', 'tools'],
      optional: {
        'evolutionApproval': { policy: 'optional-degraded', reason: 'evolutionApproval is an optional probe in this row', severity: 'info' },
      },
      provides: [],
      consumes: {
        'evolution/memory-applied': { mode: 'emit', policy: 'advisory' },
        'evolution/memory-provider-registered': { mode: 'emit', policy: 'advisory' },
      },
      emits: ['evolution/memory-applied', 'evolution/memory-provider-registered'],
      clientSeats: [],
    },
  },
}
