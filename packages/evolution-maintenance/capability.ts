// C1 capability contract: entries mirror bundle rows; generated inject is the runtime form.
export default {
  name: 'maintenance',
  entries: {
    'evolution-maintenance-tools': {
      requires: ['evolutionSkillRootReady'],
      optional: {
        'evolutionIo': { policy: 'optional-degraded', reason: 'evolutionIo is an optional probe in this row', severity: 'warning' },
        'skillUsage': { policy: 'optional-degraded', reason: 'skillUsage is an optional probe in this row', severity: 'info' },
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
