// C1 capability contract: entries mirror bundle rows; generated inject is the runtime form.
export default {
  name: 'core',
  entries: {
    'evolution-authority': {
      requires: ['evolutionIo'],
      optional: {
      },
      provides: ['evolutionMutationAuthority'],
      consumes: {
      },
      emits: [],
      clientSeats: [],
    },
    'evolution-core-runtime': {
      requires: [],
      optional: {
        'agents': { policy: 'optional-degraded', reason: 'agents is an optional probe in this row', severity: 'info' },
        'evolutionPlatform': { policy: 'optional-degraded', reason: 'ctx.inject child fiber resolves the host edge at use time', severity: 'warning' },
        'evolutionProjections': { policy: 'optional-degraded', reason: 'pure readers fall back when the projection runtime is absent', severity: 'info' },
        'sessionProjections': { policy: 'optional-degraded', reason: 'sessionProjections is an optional probe in this row', severity: 'info' },
      },
      provides: ['evolutionProjections', 'evolutionLlm'],
      consumes: {
        'agent/pre-step': { mode: 'waterfall', policy: 'advisory' },
        'agent-preset/selected': { mode: 'emit', policy: 'advisory' },
        'agent/created': { mode: 'serial', policy: 'advisory' },
        'agent/disposed': { mode: 'emit', policy: 'advisory' },
      },
      emits: [],
      clientSeats: [],
    },
    'evolution-io': {
      requires: [],
      optional: {
      },
      provides: ['evolutionIo'],
      consumes: {
      },
      emits: [],
      clientSeats: [],
    },
    'evolution-io-node': {
      requires: ['evolutionIo'],
      optional: {
      },
      provides: [],
      consumes: {
      },
      emits: [],
      clientSeats: [],
    },
    'evolution-policy': {
      requires: [],
      optional: {
        'tools': { policy: 'optional-degraded', reason: 'tools is an optional probe in this row', severity: 'info' },
      },
      provides: ['evolutionPolicy'],
      consumes: {
      },
      emits: [],
      clientSeats: [],
    },
    'evolution-state': {
      requires: ['evolutionActivationReady', 'evolutionStateStorage'],
      optional: {
      },
      provides: ['evolutionState'],
      consumes: {
      },
      emits: [],
      clientSeats: [],
    },
    'evolution-state-domain': {
      requires: ['evolutionStateStorage', 'storageDomain'],
      optional: {
      },
      provides: [],
      consumes: {
      },
      emits: [],
      clientSeats: [],
    },
    'evolution-state-storage': {
      requires: [],
      optional: {
      },
      provides: ['evolutionStateStorage'],
      consumes: {
      },
      emits: [],
      clientSeats: [],
    },
    'evolution-state-store': {
      requires: ['evolutionIo', 'evolutionStateStorage'],
      optional: {
        'evolutionMutationAuthority': { policy: 'optional-degraded', reason: 'evolutionMutationAuthority is an optional probe in this row', severity: 'info' },
      },
      provides: ['evolutionActivationReady', 'evolutionStore'],
      consumes: {
      },
      emits: [],
      clientSeats: [],
    },
  },
}
