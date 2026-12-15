// C1 capability contract: entries mirror bundle rows; generated inject is the runtime form.
export default {
  name: 'merge',
  entries: {
    'evolution-merge': {
      requires: ['evolutionSkillRootReady'],
      optional: {
        'commands': { policy: 'optional-degraded', reason: 'commands is an optional probe in this row', severity: 'info' },
        'credentials': { policy: 'optional-degraded', reason: 'credentials is an optional probe in this row', severity: 'info' },
        'evolutionActivationReady': { policy: 'optional-degraded', reason: 'evolutionActivationReady is an optional probe in this row', severity: 'info' },
        'evolutionIo': { policy: 'optional-degraded', reason: 'evolutionIo is an optional probe in this row', severity: 'warning' },
        'settings': { policy: 'optional-degraded', reason: 'settings is an optional probe in this row', severity: 'info' },
        'tools': { policy: 'optional-degraded', reason: 'tools is an optional probe in this row', severity: 'info' },
        'evolutionPolicy': { policy: 'optional-degraded', reason: 'policy stage limits are advisory', severity: 'info' },
        'evolutionApproval': { policy: 'optional-degraded', reason: 'platform write approval is optional', severity: 'info' },
        'evolutionLlm': { policy: 'optional-degraded', reason: 'merge screening uses llm when mounted', severity: 'info' },
        'evolutionPlatform': { policy: 'optional-degraded', reason: 'platform port table is optional in this row', severity: 'info' },
        'evolutionCurator': { policy: 'optional-degraded', reason: 'curator block check is optional', severity: 'info' },
        'agents': { policy: 'optional-degraded', reason: 'session agent lookup is optional', severity: 'info' },
      },
      provides: ['evolutionMerge'],
      consumes: {
        'evolution/skill-mutated': { mode: 'emit', policy: 'advisory' },
      },
      emits: [],
      clientSeats: [],
    },
  },
}
