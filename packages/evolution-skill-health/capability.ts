// C1 capability contract: entries mirror bundle rows; generated inject is the runtime form.
export default {
  name: 'skill-health',
  entries: {
    'evolution-skill-health': {
      requires: ['evolutionSkillRootReady'],
      optional: {
        'evolutionCurator': { policy: 'optional-degraded', reason: 'evolutionCurator is an optional probe in this row', severity: 'info' },
        'evolutionIo': { policy: 'optional-degraded', reason: 'evolutionIo is an optional probe in this row', severity: 'warning' },
      },
      provides: [],
      consumes: {
      },
      emits: [],
      clientSeats: [],
    },
  },
  clientEntries: {
    'src/client/index.ts': { requires: ['slots', 'locale'], seats: [] },
  },
}
