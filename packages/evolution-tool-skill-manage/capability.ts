// C1 capability contract: entries mirror bundle rows; generated inject is the runtime form.
export default {
  name: 'tool-skill-manage',
  entries: {
    'tool-skill-manage': {
      requires: ['evolutionActivationReady', 'evolutionIo', 'skillUsage', 'tools'],
      optional: {
        'evolutionApproval': { policy: 'optional-degraded', reason: 'evolutionApproval is an optional probe in this row', severity: 'info' },
        'evolutionFeedback': { policy: 'optional-degraded', reason: 'evolutionFeedback is an optional probe in this row', severity: 'info' },
        'evolutionPolicy': { policy: 'optional-degraded', reason: 'evolutionPolicy is an optional probe in this row', severity: 'info' },
        'fs': { policy: 'optional-degraded', reason: 'fs is an optional probe in this row', severity: 'warning' },
      },
      provides: [],
      consumes: {
        'internal/config': { mode: 'waterfall', policy: 'advisory' },
        'fs/observed': { mode: 'emit', policy: 'advisory' },
        'session/event': { mode: 'emit', policy: 'advisory' },
      },
      emits: [],
      clientSeats: [],
    },
  },
}
