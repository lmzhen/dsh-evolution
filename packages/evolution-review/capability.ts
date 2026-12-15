// C1 capability contract: entries mirror bundle rows; generated inject is the runtime form.
export default {
  name: 'review',
  entries: {
    'evolution-review': {
      requires: ['agents', 'evolutionSkillRootReady'],
      optional: {
        'evolutionMutationAuthority': { policy: 'optional-degraded', reason: 'evolutionMutationAuthority is an optional probe in this row', severity: 'info' },
        'evolutionPolicy': { policy: 'optional-degraded', reason: 'evolutionPolicy is an optional probe in this row', severity: 'info' },
        'evolutionState': { policy: 'optional-degraded', reason: 'evolutionState is an optional probe in this row', severity: 'info' },
        'sessionProjections': { policy: 'optional-degraded', reason: 'sessionProjections is an optional probe in this row', severity: 'info' },
        'settings': { policy: 'optional-degraded', reason: 'settings is an optional probe in this row', severity: 'info' },
        'ptcRuntime': { policy: 'optional-degraded', reason: 'PTC review routes need the platform PTC runtime; native reviews do not', severity: 'warning' },
        'tools': { policy: 'optional-degraded', reason: 'PTC review reads the native tool catalog to bind only available review tools', severity: 'info' },
        'workingDirectory': { policy: 'optional-degraded', reason: 'PTC review asks the platform working directory for the current review cwd', severity: 'info' },
      },
      provides: [],
      consumes: {
        'agent/inbox/claimed': { mode: 'emit', policy: 'advisory' },
        'agent/inbox/discarded': { mode: 'emit', policy: 'advisory' },
        'agent/inbox/inserted': { mode: 'emit', policy: 'advisory' },
        'session/event': { mode: 'emit', policy: 'advisory' },
      },
      emits: ['evolution/plan-applied', 'evolution/review-completed', 'evolution/review-error', 'evolution/review-scheduled'],
      clientSeats: [],
    },
  },
}
