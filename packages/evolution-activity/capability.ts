// C1 capability contract: entries mirror bundle rows; generated inject is the runtime form.
export default {
  name: 'activity',
  entries: {
    'evolution-activity': {
      requires: [],
      optional: {
        'evolutionIo': { policy: 'optional-degraded', reason: 'evolutionIo is an optional probe in this row', severity: 'warning' },
      },
      provides: [],
      consumes: {
        'evolution/plan-applied': { mode: 'emit', policy: 'advisory' },
        'evolution/review-completed': { mode: 'emit', policy: 'advisory' },
      },
      emits: [],
      clientSeats: [],
    },
    'evolution-feedback': {
      requires: [],
      optional: {
        'evolutionActivationReady': { policy: 'optional-degraded', reason: 'evolutionActivationReady is an optional probe in this row', severity: 'info' },
        'evolutionIo': { policy: 'optional-degraded', reason: 'evolutionIo is an optional probe in this row', severity: 'warning' },
        'skillUsage': { policy: 'optional-degraded', reason: 'skillUsage is an optional probe in this row', severity: 'info' },
      },
      provides: ['evolutionFeedback'],
      consumes: {
      },
      emits: [],
      clientSeats: [],
    },
    'evolution-learning-graph': {
      requires: ['evolutionSkillRootReady'],
      optional: {
        'commands': { policy: 'optional-degraded', reason: 'commands is an optional probe in this row', severity: 'info' },
        'evolutionApproval': { policy: 'optional-degraded', reason: 'evolutionApproval is an optional probe in this row', severity: 'info' },
        'evolutionIo': { policy: 'optional-degraded', reason: 'evolutionIo is an optional probe in this row', severity: 'warning' },
        'evolutionPolicy': { policy: 'optional-degraded', reason: 'evolutionPolicy is an optional probe in this row', severity: 'info' },
        'memory': { policy: 'optional-degraded', reason: 'memory is an optional probe in this row', severity: 'info' },
        'skillUsage': { policy: 'optional-degraded', reason: 'skillUsage is an optional probe in this row', severity: 'info' },
      },
      provides: [],
      consumes: {
      },
      emits: [],
      clientSeats: [],
    },
    'evolution-replay': {
      requires: [],
      optional: {
        'evolutionIo': { policy: 'optional-degraded', reason: 'evolutionIo is an optional probe in this row', severity: 'warning' },
      },
      provides: ['evolutionReplay'],
      consumes: {
        'evolution/plan-applied': { mode: 'emit', policy: 'advisory' },
        'evolution/review-completed': { mode: 'emit', policy: 'advisory' },
      },
      emits: [],
      clientSeats: [],
    },
    'evolution-threat': {
      requires: [],
      optional: {
        'tools': { policy: 'optional-degraded', reason: 'tools is an optional probe in this row', severity: 'info' },
      },
      provides: [],
      consumes: {
      },
      emits: [],
      clientSeats: [],
    },
  },
}
